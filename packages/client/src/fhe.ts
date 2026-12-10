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
    add64(v: number | bigint): unknown;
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

/** The second step of a turn that is not a dash. */
export const HOLD_STEP = 4;

/**
 * Encrypt a turn: [dir] for a plain move or [first, second] for a dash. A turn is always two values,
 * so a plain move sends a hold as its second step and looks the same on chain as a dash.
 */
export async function encryptDirs(fhe: Fhe, contract: string, user: string, dirs: number[]): Promise<Encrypted> {
  return encryptValues(fhe, contract, user, [dirs[0], dirs[1] ?? HOLD_STEP]);
}

/** Encrypt a list of 8-bit values under one proof. */
async function encryptValues(fhe: Fhe, contract: string, user: string, values: number[]): Promise<Encrypted> {
  const input = fhe.createEncryptedInput(contract, user);
  for (const v of values) input.add8(v);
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
  const tries = opts.tries ?? 60;
  for (let i = 1; ; i++) {
    try {
      return await f();
    } catch (e) {
      if (i >= tries || !isNotReady(e)) throw e;
      await new Promise((r) => setTimeout(r, opts.waitMs ?? 800));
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
 * Every direction, encrypted twice: [N,S,W,E,HOLD, N,S,W,E,HOLD] for one move. Made while the player
 * thinks, so a move goes out the moment they choose. Only the handles sent ever reach the chain, and each
 * pack is used once, so no two rounds share a ciphertext.
 */
export interface DirPack {
  handles: string[];
  proof: string;
}

/**
 * Moves sealed under one proof. Proving takes about the same time for 2 values or 88 (about 14 s on a
 * server, longer on a phone), so a chase's first seal covers every round (MOVES_PER_CHASE) and the den
 * choices: 88 values, 704 bits, well under an input's 2048. A chase resumed on another page seals 4 at a time.
 */
export const MOVES_PER_SEAL = 4;
export const MOVES_PER_CHASE = 8;

/** A uniformly random permutation of 0..n-1 (Fisher-Yates over crypto randomness, no modulo bias). */
export function shuffled(n: number, random = (max: number) => uniform(max)): number[] {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = random(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function uniform(max: number): number {
  const limit = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  for (;;) {
    globalThis.crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % max;
  }
}

/**
 * Seal `moves` packs under one proof. A handle carries its index in the proof's list (byte 21), and the
 * proof travels with every move, so the values are encrypted in a random order known only to this
 * browser: the index of the handle a move sends says nothing about its direction.
 */
export async function encryptPacks(
  fhe: Fhe,
  contract: string,
  user: string,
  moves = MOVES_PER_SEAL,
): Promise<DirPack[]> {
  return (await sealPacks(fhe, contract, user, moves, false)).packs;
}

/** The eight den choices, encrypted: handles[i] holds den index i. */
export type DenPack = DirPack;

/**
 * The first seal of a chase: the eight den choices and the first moves under one proof, so choosing a
 * den costs no extra proving. The order is shuffled the same way, so the den handle sent says nothing.
 */
export async function encryptStartPacks(
  fhe: Fhe,
  contract: string,
  user: string,
  moves = MOVES_PER_SEAL,
): Promise<{ den: DenPack; packs: DirPack[] }> {
  const out = await sealPacks(fhe, contract, user, moves, true);
  return { den: out.den!, packs: out.packs };
}

async function sealPacks(fhe: Fhe, contract: string, user: string, moves: number, withDen: boolean) {
  const dens = withDen ? 8 : 0;
  const n = moves * 10 + dens;
  // logical item i: moves first (move i/10, direction i%5), then den index i - moves*10;
  // it is encrypted at position slot[i]
  const slot = shuffled(n);
  const values = new Array<number>(n);
  for (let i = 0; i < n; i++) values[slot[i]] = i < moves * 10 ? i % 5 : i - moves * 10;
  const e = await encryptValues(fhe, contract, user, values);
  const packs = Array.from({ length: moves }, (_, m) => ({
    handles: Array.from({ length: 10 }, (_, k) => e.handles[slot[m * 10 + k]]),
    proof: e.proof,
  }));
  const den = withDen
    ? { handles: Array.from({ length: dens }, (_, k) => e.handles[slot[moves * 10 + k]]), proof: e.proof }
    : undefined;
  return { packs, den };
}

/** One pack (kept for scripts and tests): a single move, still in a random order. */
export async function encryptPack(fhe: Fhe, contract: string, user: string): Promise<DirPack> {
  return (await encryptPacks(fhe, contract, user, 1))[0];
}

/** The two handles of a turn out of a pack: [dir] (a plain move, second step a hold) or [first, second]. */
export function pickFromPack(pack: DirPack, dirs: number[]): Encrypted {
  return { handles: [pack.handles[dirs[0]], pack.handles[5 + (dirs[1] ?? HOLD_STEP)]], proof: pack.proof };
}

/** Encrypt the index (0-7) of the den the Quarry starts in. Only the Quarry can read it back. */
export async function encryptDen(fhe: Fhe, contract: string, user: string, index: number): Promise<Encrypted> {
  return encryptValues(fhe, contract, user, [index]);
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
