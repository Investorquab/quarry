import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import type { ContractTransactionReceipt } from "ethers";
import { wallsFrom, type GameMap } from "@quarry/core";
import { configFor, type QuarryConfig } from "../scripts/config";
import type { Quarry } from "../types";

export const NO_SNIFF = 255;
export const Phase = { None: 0, QuarryTurn: 1, HoundTurn: 2, Settling: 3, Ended: 4 } as const;
export const Outcome = { None: 0, Escaped: 1, Caught: 2, QuarryTimedOut: 3, HoundsTimedOut: 4 } as const;
export const TIMEOUT = 600;
/** The second step of a turn that is not a dash. */
export const HOLD = 4;

/** What a public decryption returns: the values, their ABI encoding and the KMS proof. */
export interface Decrypted {
  clearValues: Record<string, unknown>;
  abiEncodedClearValues: string;
  decryptionProof: string;
}

/**
 * A small test map whose eight dens are all 18 (C3), so every test knows where the Quarry starts.
 *   wall 19 (east of the den); walls 37 and 44 box in the corner south-east of hound 0 at 36.
 *   hounds start at 36, 62, 63.
 */
export const LAB: GameMap = {
  name: "Lab",
  walls: wallsFrom([19, 37, 44]),
  dens: [18, 18, 18, 18, 18, 18, 18, 18],
  houndStarts: [36, 62, 63],
  rounds: 8,
  coverRounds: [3, 6],
  dashes: 2,
  sniffRadius: 2,
  houndSteps: 2,
  catchRadius: 0,
};

export function labWith(over: Partial<GameMap>): GameMap {
  return { ...LAB, ...over };
}

export interface Ctx {
  c: Quarry;
  addr: string;
  owner: HardhatEthersSigner;
  quarry: HardhatEthersSigner;
  house: HardhatEthersSigner;
  stranger: HardhatEthersSigner;
  human: HardhatEthersSigner;
}

export async function deployQuarry(map: GameMap = LAB, cfg?: Partial<QuarryConfig>): Promise<Ctx> {
  const [owner, quarry, house, stranger, human] = await ethers.getSigners();
  const factory = await ethers.getContractFactory("Quarry");
  const c = (await factory.deploy({ ...configFor(map, TIMEOUT), ...cfg }, house.address)) as unknown as Quarry;
  await c.waitForDeployment();
  return { c, addr: await c.getAddress(), owner, quarry, house, stranger, human };
}

/** One match, driven from the test as both sides. */
export class Play {
  constructor(
    readonly ctx: Ctx,
    readonly id: bigint,
  ) {}

  /** Start a match as `as`, choosing den index `den` (encrypted). */
  static async start(ctx: Ctx, hounds = ethers.ZeroAddress, den = 0, as = ctx.quarry): Promise<Play> {
    const inp = await fhevm.createEncryptedInput(ctx.addr, as.address).add8(den).encrypt();
    await (await ctx.c.connect(as).createMatch(hounds, inp.handles[0], inp.inputProof)).wait();
    return new Play(ctx, await ctx.c.matchCount());
  }

  get c() {
    return this.ctx.c;
  }

  async state() {
    return this.c.getMatch(this.id);
  }

  async pos(as = this.ctx.quarry): Promise<number> {
    const m = await this.state();
    return Number(await fhevm.userDecryptEuint(FhevmType.euint8, m.pos, this.ctx.addr, as));
  }

  async dashesLeft(as = this.ctx.quarry): Promise<number> {
    const m = await this.state();
    return Number(await fhevm.userDecryptEuint(FhevmType.euint8, m.dashesLeft, this.ctx.addr, as));
  }

  /** One turn: a step, then a second step that only counts as a dash (HOLD = no dash). */
  async move(dir: number, second = HOLD): Promise<ContractTransactionReceipt> {
    const inp = await fhevm
      .createEncryptedInput(this.ctx.addr, this.ctx.quarry.address)
      .add8(dir)
      .add8(second)
      .encrypt();
    const tx = await this.c.connect(this.ctx.quarry).move(this.id, inp.handles[0], inp.handles[1], inp.inputProof);
    return (await tx.wait())!;
  }

  async dash(a: number, b: number): Promise<ContractTransactionReceipt> {
    return this.move(a, b);
  }

  /** Settle the round (if still pending) and move, in one transaction. Pass `r` to reuse a fetched result. */
  async settleAndMove(
    dir: number,
    r?: Decrypted,
    as = this.ctx.quarry,
    second = HOLD,
  ): Promise<ContractTransactionReceipt> {
    const res = r ?? (await this.decryptRound());
    const inp = await fhevm.createEncryptedInput(this.ctx.addr, as.address).add8(dir).add8(second).encrypt();
    const tx = await this.c
      .connect(as)
      .settleAndMove(
        this.id,
        res.abiEncodedClearValues,
        res.decryptionProof,
        inp.handles[0],
        inp.handles[1],
        inp.inputProof,
      );
    return (await tx.wait())!;
  }

  async settleAndDash(a: number, b: number, r?: Decrypted): Promise<ContractTransactionReceipt> {
    return this.settleAndMove(a, r, this.ctx.quarry, b);
  }

  async hounds(cells: [number, number, number], sniffer = NO_SNIFF, as = this.ctx.house) {
    return (await (await this.c.connect(as).houndTurn(this.id, cells, sniffer)).wait())!;
  }

  /** Hounds stay where they are. */
  async houndsStay(as = this.ctx.house) {
    const m = await this.state();
    return this.hounds([Number(m.houndCells[0]), Number(m.houndCells[1]), Number(m.houndCells[2])], NO_SNIFF, as);
  }

  async decryptRound(): Promise<Decrypted> {
    const m = await this.state();
    const handles: string[] = [m.caught];
    if ((Number(await this.c.coverRounds()) >> Number(m.round)) & 1) handles.push(m.coverPos);
    return fhevm.publicDecrypt(handles);
  }

  async settle(as = this.ctx.stranger) {
    const r = await this.decryptRound();
    return (await (await this.c.connect(as).settleRound(this.id, r.abiEncodedClearValues, r.decryptionProof)).wait())!;
  }

  /** Quarry moves, hounds stay, round settles. */
  async round(dir: number) {
    await this.move(dir);
    await this.houndsStay();
    return this.settle();
  }

  async decryptRoute(): Promise<Decrypted> {
    const m = await this.state();
    const steps = await this.c.getStepHandles(this.id);
    return fhevm.publicDecrypt([m.den, ...steps]);
  }

  async publishRoute(as = this.ctx.stranger) {
    const r = await this.decryptRoute();
    return (await (await this.c.connect(as).publishRoute(this.id, r.abiEncodedClearValues, r.decryptionProof)).wait())!;
  }
}

export function hcu(receipt: ContractTransactionReceipt): number | undefined {
  const f = (fhevm as any).computeTransactionHCU ?? (fhevm as any).debugger?.computeTransactionHCU;
  return f ? f.call(fhevm, receipt)?.globalHCU : undefined;
}

export async function cannotDecrypt(
  handle: string,
  addr: string,
  who: HardhatEthersSigner,
  type: FhevmType.euint8 | FhevmType.ebool = FhevmType.euint8,
) {
  try {
    if (type === FhevmType.ebool) await fhevm.userDecryptEbool(handle, addr, who);
    else await fhevm.userDecryptEuint(FhevmType.euint8, handle, addr, who);
    return false;
  } catch {
    return true;
  }
}

export async function passTime(seconds: number) {
  await ethers.provider.send("evm_increaseTime", [seconds]);
  await ethers.provider.send("evm_mine", []);
}

/** Replace the 32-byte word i of ABI-encoded cleartexts. */
export function forgeWord(abi: string, i: number, value: bigint): string {
  const hex = abi.slice(2);
  const word = value.toString(16).padStart(64, "0");
  return "0x" + hex.slice(0, i * 64) + word + hex.slice((i + 1) * 64);
}
