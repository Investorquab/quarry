import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { Dir } from "@quarry/core";
import { Outcome, Play, TIMEOUT, deployQuarry, passTime, type Ctx } from "./helpers";
import type { ChaseWager, RoyalSeals } from "../types";

type Signer = Ctx["quarry"];

interface W {
  ctx: Ctx;
  seals: RoyalSeals;
  sealsAddr: string;
  wager: ChaseWager;
  wagerAddr: string;
}

/** Quarry, seals and wager contracts, with the Quarry player and the friend (`human`) holding seals. */
async function setup(): Promise<W> {
  const ctx = await deployQuarry();
  const seals = (await (await ethers.getContractFactory("RoyalSeals")).deploy(ctx.addr)) as unknown as RoyalSeals;
  const sealsAddr = await seals.getAddress();
  const wager = (await (await ethers.getContractFactory("ChaseWager")).deploy(sealsAddr)) as unknown as ChaseWager;
  const wagerAddr = await wager.getAddress();
  // each player earns seals the normal way: escaping the house hounds
  for (const who of [ctx.quarry, ctx.human]) {
    const p = await Play.start({ ...ctx, quarry: who });
    for (let r = 0; r < 8; r++) await p.round(Dir.HOLD);
    await p.publishRoute();
    await (await seals.claim(p.id)).wait();
    await (await seals.connect(who).setOperator(wagerAddr, 2 ** 40)).wait();
  }
  return { ctx, seals, sealsAddr, wager, wagerAddr };
}

async function balance(w: W, who: Signer): Promise<bigint> {
  const h = await w.seals.confidentialBalanceOf(who.address);
  return fhevm.userDecryptEuint(FhevmType.euint64, h, w.sealsAddr, who);
}

async function stake(w: W, id: bigint, who: Signer, amount: number) {
  const inp = await fhevm.createEncryptedInput(w.wagerAddr, who.address).add64(amount).encrypt();
  return (await w.wager.connect(who).stake(id, inp.handles[0], inp.inputProof)).wait();
}

/** A friend chase: `quarry` hides, `human` runs the hounds. */
async function friendChase(w: W) {
  return Play.start(w.ctx, w.ctx.human.address);
}

async function escape(p: Play, w: W) {
  for (let r = 0; r < 8; r++) {
    await p.move(Dir.HOLD);
    await p.houndsStay(w.ctx.human);
    await p.settle();
  }
  expect((await p.state()).outcome).to.eq(Outcome.Escaped);
  await p.publishRoute();
}

async function catchIt(p: Play, w: W) {
  await p.move(Dir.HOLD);
  await p.hounds([34, 62, 63], 255, w.ctx.human);
  await p.settle();
  await p.move(Dir.HOLD);
  await p.hounds([18, 62, 63], 255, w.ctx.human);
  await p.settle();
  expect((await p.state()).outcome).to.eq(Outcome.Caught);
  await p.publishRoute();
}

async function canRead(handle: string, contract: string, who: Signer) {
  try {
    await fhevm.userDecryptEuint(FhevmType.euint64, handle, contract, who);
    return true;
  } catch {
    return false;
  }
}

describe("ChaseWager", function () {
  before(function () {
    if (!fhevm.isMock) this.skip();
  });

  it("the Quarry escapes: it wins the smaller stake, the extra goes back to whoever put it in", async function () {
    const w = await setup();
    const { quarry, human } = w.ctx;
    const [q0, h0] = [await balance(w, quarry), await balance(w, human)];
    const p = await friendChase(w);
    await stake(w, p.id, quarry, 5);
    await stake(w, p.id, human, 9);
    expect(await balance(w, quarry)).to.eq(q0 - 5n);
    expect(await balance(w, human)).to.eq(h0 - 9n);
    await escape(p, w);
    await expect(w.wager.connect(w.ctx.stranger).settle(p.id))
      .to.emit(w.wager, "WagerSettled")
      .withArgs(p.id, quarry.address);
    expect(await balance(w, quarry)).to.eq(q0 + 5n);
    expect(await balance(w, human)).to.eq(h0 - 5n);
  });

  it("the hounds catch the Quarry: they win it", async function () {
    const w = await setup();
    const { quarry, human } = w.ctx;
    const [q0, h0] = [await balance(w, quarry), await balance(w, human)];
    const p = await friendChase(w);
    await stake(w, p.id, quarry, 7);
    await stake(w, p.id, human, 3);
    await catchIt(p, w);
    await expect(w.wager.settle(p.id)).to.emit(w.wager, "WagerSettled").withArgs(p.id, human.address);
    expect(await balance(w, quarry)).to.eq(q0 - 3n);
    expect(await balance(w, human)).to.eq(h0 + 3n);
  });

  it("hounds that stall lose the wager to the Quarry", async function () {
    const w = await setup();
    const { quarry, human } = w.ctx;
    const q0 = await balance(w, quarry);
    const p = await friendChase(w);
    await stake(w, p.id, quarry, 4);
    await stake(w, p.id, human, 4);
    await p.move(Dir.HOLD);
    await passTime(TIMEOUT + 1);
    await w.ctx.c.claimTimeout(p.id);
    expect((await p.state()).outcome).to.eq(Outcome.HoundsTimedOut);
    await p.publishRoute();
    await w.wager.settle(p.id);
    expect(await balance(w, quarry)).to.eq(q0 + 4n);
  });

  it("refunds a lone stake when the other side never staked", async function () {
    const w = await setup();
    const { human } = w.ctx;
    const h0 = await balance(w, human);
    const p = await friendChase(w);
    await stake(w, p.id, human, 6);
    await escape(p, w);
    await expect(w.wager.settle(p.id)).to.emit(w.wager, "WagerSettled").withArgs(p.id, ethers.ZeroAddress);
    expect(await balance(w, human)).to.eq(h0);
  });

  it("an empty bluff stakes nothing: a stake above the balance moves zero, and nothing is at risk", async function () {
    const w = await setup();
    const { quarry, human } = w.ctx;
    const [q0, h0] = [await balance(w, quarry), await balance(w, human)];
    const p = await friendChase(w);
    await stake(w, p.id, quarry, 1_000_000);
    await stake(w, p.id, human, 8);
    expect(await balance(w, quarry)).to.eq(q0);
    await escape(p, w);
    await w.wager.settle(p.id);
    expect(await balance(w, quarry)).to.eq(q0);
    expect(await balance(w, human)).to.eq(h0);
  });

  it("each stake is readable by its own player only", async function () {
    const w = await setup();
    const { quarry, human, stranger, house } = w.ctx;
    const p = await friendChase(w);
    await stake(w, p.id, quarry, 5);
    await stake(w, p.id, human, 9);
    const [qs, hs] = await w.wager.getWager(p.id);
    expect(await canRead(qs, w.wagerAddr, quarry)).to.eq(true);
    for (const who of [human, stranger, house]) expect(await canRead(qs, w.wagerAddr, who)).to.eq(false);
    expect(await canRead(hs, w.wagerAddr, human)).to.eq(true);
    for (const who of [quarry, stranger, house]) expect(await canRead(hs, w.wagerAddr, who)).to.eq(false);
  });

  describe("attacks", function () {
    it("no wager on a chase against the house hounds, or against yourself", async function () {
      const w = await setup();
      const house = await Play.start(w.ctx);
      await expect(stake(w, house.id, w.ctx.quarry, 1)).to.be.revertedWithCustomError(w.wager, "NotFriendChase");
      const self = await Play.start(w.ctx, w.ctx.quarry.address);
      await expect(stake(w, self.id, w.ctx.quarry, 1)).to.be.revertedWithCustomError(w.wager, "NotFriendChase");
      await expect(stake(w, 999n, w.ctx.quarry, 1)).to.be.revertedWithCustomError(w.wager, "NotFriendChase");
    });

    it("a stranger can't stake on someone else's chase, and nobody stakes twice", async function () {
      const w = await setup();
      const p = await friendChase(w);
      await expect(stake(w, p.id, w.ctx.stranger, 1)).to.be.revertedWithCustomError(w.wager, "NotAPlayer");
      await stake(w, p.id, w.ctx.quarry, 1);
      await expect(stake(w, p.id, w.ctx.quarry, 1)).to.be.revertedWithCustomError(w.wager, "AlreadyStaked");
    });

    it("stakes close once round 1 is over, so nobody stakes knowing how it is going", async function () {
      const w = await setup();
      const p = await friendChase(w);
      await p.move(Dir.HOLD);
      await p.houndsStay(w.ctx.human);
      await expect(stake(w, p.id, w.ctx.human, 1)).to.be.revertedWithCustomError(w.wager, "StakesClosed");
      await p.settle();
      await expect(stake(w, p.id, w.ctx.quarry, 1)).to.be.revertedWithCustomError(w.wager, "StakesClosed");
    });

    it("pays out only after the route is checked, and only once", async function () {
      const w = await setup();
      const p = await friendChase(w);
      await stake(w, p.id, w.ctx.quarry, 2);
      await expect(w.wager.settle(p.id)).to.be.revertedWithCustomError(w.wager, "NotSettleable");
      for (let r = 0; r < 8; r++) {
        await p.move(Dir.HOLD);
        await p.houndsStay(w.ctx.human);
        await p.settle();
      }
      await expect(w.wager.settle(p.id)).to.be.revertedWithCustomError(w.wager, "NotSettleable");
      await p.publishRoute();
      await w.wager.settle(p.id);
      await expect(w.wager.settle(p.id)).to.be.revertedWithCustomError(w.wager, "AlreadySettled");
    });

    it("can't take seals from a player who never made the wager contract an operator", async function () {
      const w = await setup();
      await (await w.seals.connect(w.ctx.quarry).setOperator(w.wagerAddr, 0)).wait();
      const p = await friendChase(w);
      await expect(stake(w, p.id, w.ctx.quarry, 1)).to.be.reverted;
    });

    it("refuses a stake encrypted by someone else", async function () {
      const w = await setup();
      const p = await friendChase(w);
      const theirs = await fhevm.createEncryptedInput(w.wagerAddr, w.ctx.human.address).add64(1).encrypt();
      await expect(w.wager.connect(w.ctx.quarry).stake(p.id, theirs.handles[0], theirs.inputProof)).to.be.reverted;
    });

    it("a chase with no stakes has nothing to settle", async function () {
      const w = await setup();
      const p = await friendChase(w);
      await escape(p, w);
      await expect(w.wager.settle(p.id)).to.be.revertedWithCustomError(w.wager, "NothingStaked");
    });
  });
});
