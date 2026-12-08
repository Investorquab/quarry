import { Wallet, hexlify, type Signer, type TypedDataField } from "ethers";

/**
 * The part of a Zama FHEVM instance Quarry uses. Both the relayer SDK (Sepolia) and the
 * mock (a local Hardhat node) provide it, so the web app and the service work with either.
 */
export interface Fhe {
  createEncryptedInput(
    contract: string,
    user: string,
  ): {
    add8(v: number | bigint): unknown;
    encrypt(): Promise<{ handles: Uint8Array[]; inputProof: Uint8Array }>;
  };
  generateKeypair(): { publicKey: string; privateKey: string };
  createEIP712(
    publicKey: string,
    contracts: string[],
    start: number,
    days: number,
  ): {
    domain: Record<string, unknown>;
    types: Record<string, readonly { name: string; type: string }[]>;
    message: Record<string, unknown>;
  };
  userDecrypt(
    handles: { handle: string; contractAddress: string }[],
    privateKey: string,
    publicKey: string,
    signature: string,
    contracts: string[],
    user: string,
    start: number,
    days: number,
  ): Promise<Readonly<Record<string, bigint | boolean | string>>>;
  publicDecrypt(handles: string[]): Promise<{
    clearValues: Readonly<Record<string, bigint | boolean | string>>;
    abiEncodedClearValues: string;
    decryptionProof: string;
  }>;
}

export interface Encrypted {
  handles: string[];
  proof: string;
}

/** Encrypt one or two directions for a move or a dash. */
export async function encryptDirs(fhe: Fhe, contract: string, user: string, dirs: number[]): Promise<Encrypted> {
  const input = fhe.createEncryptedInput(contract, user);
  for (const d of dirs) input.add8(d);
  const out = await input.encrypt();
  return {
    handles: out.handles.map((h) => hexlify(h)),
    proof: hexlify(out.inputProof),
  };
}

const ZERO = "0x" + "00".repeat(32);

/** Results are not ready until the coprocessor has computed them; the gateway may also lag the chain. */
export function isNotReady(e: unknown): boolean {
  const s = String((e as { message?: string })?.message ?? e);
  return /not initialized|not authorized|not allowed|not ready|not found|header not found|unknown block|404|503/i.test(
    s,
  );
}

export async function retry<T>(f: () => Promise<T>, opts: { tries?: number; waitMs?: number } = {}): Promise<T> {
  const tries = opts.tries ?? 30;
  for (let i = 1; ; i++) {
    try {
      return await f();
    } catch (e) {
      if (i >= tries || !isNotReady(e)) throw e;
      await new Promise((r) => setTimeout(r, opts.waitMs ?? 2000));
    }
  }
}

/**
 * Decrypts handles the signer is allowed to read. The signature authorises a keypair for a few days,
 * so a player signs once (a guest key signs silently) and later reads reuse it.
 */
export class Decryptor {
  private session?: {
    publicKey: string;
    privateKey: string;
    signature: string;
    start: number;
  };

  constructor(
    readonly fhe: Fhe,
    readonly contract: string,
    readonly signer: Signer,
    readonly days = 7,
  ) {}

  private async auth() {
    if (this.session) return this.session;
    const { publicKey, privateKey } = this.fhe.generateKeypair();
    const start = Math.floor(Date.now() / 1000);
    const eip = this.fhe.createEIP712(publicKey, [this.contract], start, this.days);
    const types = {
      UserDecryptRequestVerification: eip.types.UserDecryptRequestVerification as TypedDataField[],
    };
    const signature = await this.signer.signTypedData(eip.domain, types, eip.message);
    this.session = { publicKey, privateKey, signature, start };
    return this.session;
  }

  /** `tries`: how often to retry while the relayer has not caught up (1 means no retries). */
  async decrypt(handles: string[], tries?: number): Promise<Map<string, bigint | boolean>> {
    const live = handles.filter((h) => h && h !== ZERO);
    const out = new Map<string, bigint | boolean>();
    if (live.length === 0) return out;
    const s = await this.auth();
    const user = await this.signer.getAddress();
    const res = await retry(
      () =>
        this.fhe.userDecrypt(
          live.map((handle) => ({ handle, contractAddress: this.contract })),
          s.privateKey,
          s.publicKey,
          s.signature.replace(/^0x/, ""),
          [this.contract],
          user,
          s.start,
          this.days,
        ),
      { tries },
    );
    for (const [k, v] of Object.entries(res)) out.set(k.toLowerCase(), typeof v === "string" ? BigInt(v) : v);
    return out;
  }

  async decryptOne(handle: string, tries?: number): Promise<bigint | boolean | undefined> {
    return (await this.decrypt([handle], tries)).get(handle.toLowerCase());
  }
}

/** Public decryption with the KMS proof, ready to pass to settleRound or publishRoute. */
export async function publicDecrypt(fhe: Fhe, handles: string[]) {
  return retry(() => fhe.publicDecrypt(handles));
}

/**
 * Every direction, encrypted twice under one proof: [N,S,W,E,HOLD, N,S,W,E,HOLD]. Made while the player
 * thinks, so a move goes out the moment they choose. Only the handles sent ever reach the chain; a pack
 * is used once and thrown away, so no two rounds share a ciphertext.
 */
export interface DirPack {
  handles: string[];
  proof: string;
}

export async function encryptPack(fhe: Fhe, contract: string, user: string): Promise<DirPack> {
  const e = await encryptDirs(fhe, contract, user, [0, 1, 2, 3, 4, 0, 1, 2, 3, 4]);
  return { handles: e.handles, proof: e.proof };
}

/** The handles for a move ([dir]) or a dash ([first, second]) out of a pack. */
export function pickFromPack(pack: DirPack, dirs: number[]): Encrypted {
  const h = dirs.length > 1 ? [pack.handles[dirs[0]], pack.handles[5 + dirs[1]]] : [pack.handles[dirs[0]]];
  return { handles: h, proof: pack.proof };
}

/** What happened when a stranger asked to read the Quarry's hidden cell. */
export interface FindAttempt {
  /** The fresh address that asked. */
  stranger: string;
  handle: string;
  /** True when the relayer refused; false when it could not be reached (nothing was learned either way). */
  refused: boolean;
  /** Only set if a decryption ever succeeded, which would be a bug. */
  value?: bigint | boolean;
  message: string;
  ms: number;
}

const REFUSAL = /not authori[sz]ed|not allowed|unauthori[sz]ed|forbidden|denied|403/i;

/**
 * Try to find the Quarry: a brand-new key signs a real user-decryption request for the hidden cell,
 * exactly as the player's own key would. The ACL only lets the player read it, so the relayer refuses.
 */
export async function tryToFind(fhe: Fhe, contract: string, handle: string): Promise<FindAttempt> {
  const stranger = Wallet.createRandom();
  const t0 = Date.now();
  try {
    const value = await new Decryptor(fhe, contract, stranger, 1).decryptOne(handle, 1);
    return { stranger: stranger.address, handle, refused: false, value, message: "decrypted", ms: Date.now() - t0 };
  } catch (e) {
    const message = String((e as { message?: string })?.message ?? e).slice(0, 300);
    return { stranger: stranger.address, handle, refused: REFUSAL.test(message), message, ms: Date.now() - t0 };
  }
}
