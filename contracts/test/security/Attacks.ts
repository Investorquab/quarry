import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { Dir } from "@quarry/core";
import { Outcome, Phase, Play, deployQuarry, type Ctx } from "../helpers";
import type { RoyalSeals } from "../../types";

/**
 * The internal audit's attacks on the contracts, kept as regression tests. Each one tries something
 * a player, a hound controller or a stranger should not be able to do, and expects it to fail.
 */

async function deploySeals(ctx: Ctx) {
  const seals = (await (await ethers.getContractFactory("RoyalSeals")).deploy(ctx.addr)) as unknown as RoyalSeals;
  await seals.waitForDeployment();
  return seals;
}

/** The Quarry plays a whole chase where `hounds` never moves, so it always escapes. */
async function farm(ctx: Ctx, hounds: Ctx["quarry"]) {
  const p = await Play.start(ctx, hounds.address);
  for (let r = 0; r < Number(await ctx.c.rounds()); r++) {
    await p.move(Dir.HOLD);
    await p.houndsStay(hounds);
    await p.settle();
  }
  expect((await p.state()).outcome).to.eq(Outcome.Escaped);
  await p.publishRoute();
  return p;
}

async function canRead(type: FhevmType, handle: string, contract: string, who: Ctx["quarry"]) {
  try {
    await fhevm.userDecryptEuint(type as FhevmType.euint8, handle, contract, who);
    return true;
  } catch {
    return false;
  }
}

describe("Security: attacks on the contracts", function () {
  before(function () {
    if (!fhevm.isMock) this.skip();
  });

  describe("Royal Seals farming", function () {
    it("a player who runs their own hounds cannot claim seals", async function () {
      const ctx = await deployQuarry();
      const seals = await deploySeals(ctx);
      const p = await farm(ctx, ctx.quarry);
      await expect(seals.claim(p.id)).to.be.revertedWithCustomError(seals, "NoPrize");
    });

    it("nor can a friend running the hounds hand them a free escape", async function () {
      const ctx = await deployQuarry();
      const seals = await deploySeals(ctx);
      const p = await farm(ctx, ctx.human);
      await expect(seals.claim(p.id)).to.be.revertedWithCustomError(seals, "NoPrize");
    });

    it("a stranger who claims a house chase pays its Quarry, not themselves", async function () {
      const ctx = await deployQuarry();
      const seals = await deploySeals(ctx);
      const p = await farm(ctx, ctx.house);
      await (await seals.connect(ctx.stranger).claim(p.id)).wait();
      const mine = await seals.confidentialBalanceOf(ctx.stranger.address);
      expect(mine).to.eq(ethers.ZeroHash);
      const theirs = await seals.confidentialBalanceOf(ctx.quarry.address);
      expect(await canRead(FhevmType.euint64, theirs, await seals.getAddress(), ctx.stranger)).to.eq(false);
      expect(await canRead(FhevmType.euint64, theirs, await seals.getAddress(), ctx.house)).to.eq(false);
    });

    it("the house's own key cannot farm a chase against itself", async function () {
      const ctx = await deployQuarry();
      const seals = await deploySeals(ctx);
      const p = await Play.start({ ...ctx, quarry: ctx.house });
      const run = new Play({ ...ctx, quarry: ctx.house }, p.id);
      for (let r = 0; r < Number(await ctx.c.rounds()); r++) await run.round(Dir.HOLD);
      await run.publishRoute();
      await expect(seals.claim(p.id)).to.be.revertedWithCustomError(seals, "NoPrize");
    });

    it("cannot claim a chase that does not exist", async function () {
      const ctx = await deployQuarry();
      const seals = await deploySeals(ctx);
      await expect(seals.claim(999)).to.be.revertedWithCustomError(seals, "NotFinished");
    });
  });

  describe("encrypted inputs", function () {
    it("refuses a move encrypted by someone else", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      const theirs = await fhevm.createEncryptedInput(ctx.addr, ctx.stranger.address).add8(Dir.N).add8(4).encrypt();
      await expect(ctx.c.connect(ctx.quarry).move(p.id, theirs.handles[0], theirs.handles[1], theirs.inputProof)).to.be
        .reverted;
    });

    it("refuses a move encrypted for another contract", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      const other = await deployQuarry();
      const inp = await fhevm.createEncryptedInput(other.addr, ctx.quarry.address).add8(Dir.N).add8(4).encrypt();
      await expect(ctx.c.connect(ctx.quarry).move(p.id, inp.handles[0], inp.handles[1], inp.inputProof)).to.be.reverted;
    });

    it("a stranger cannot replay the Quarry's own encrypted move", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      const inp = await fhevm.createEncryptedInput(ctx.addr, ctx.quarry.address).add8(Dir.N).add8(4).encrypt();
      await expect(
        ctx.c.connect(ctx.stranger).move(p.id, inp.handles[0], inp.handles[1], inp.inputProof),
      ).to.be.revertedWithCustomError(ctx.c, "NotQuarry");
    });
  });

  describe("secrets during the chase", function () {
    it("the hounds cannot read the Quarry's square or any of its steps", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.move(Dir.N);
      const m = await p.state();
      expect(await canRead(FhevmType.euint8, m.pos, ctx.addr, ctx.house)).to.eq(false);
      for (const h of await ctx.c.getStepHandles(p.id))
        expect(await canRead(FhevmType.euint8, h, ctx.addr, ctx.house)).to.eq(false);
      expect(await canRead(FhevmType.euint8, m.den, ctx.addr, ctx.house)).to.eq(false);
      expect(await canRead(FhevmType.euint8, m.pos, ctx.addr, ctx.quarry)).to.eq(true);
    });

    it("the steps cannot be publicly decrypted before the chase ends", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.move(Dir.N);
      let refused = false;
      await p.decryptRoute().catch(() => (refused = true));
      expect(refused).to.eq(true);
    });

    it("a sniff answer is for the hound controller only", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.move(Dir.HOLD);
      const m = await p.state();
      await p.hounds([Number(m.houndCells[0]), Number(m.houndCells[1]), Number(m.houndCells[2])], 0);
      const sniff = await ctx.c.getSniff(p.id, 1);
      expect(await canRead(FhevmType.ebool, sniff, ctx.addr, ctx.quarry)).to.eq(false);
      expect(await canRead(FhevmType.ebool, sniff, ctx.addr, ctx.stranger)).to.eq(false);
    });
  });

  describe("chosen den and hidden dashes (v3)", function () {
    it("nobody but the Quarry can read the den it chose, its square, or its dashes left", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx, ethers.ZeroAddress, 5);
      await p.dash(Dir.N, Dir.W);
      const m = await p.state();
      for (const who of [ctx.house, ctx.stranger, ctx.owner]) {
        expect(await canRead(FhevmType.euint8, m.den, ctx.addr, who)).to.eq(false);
        expect(await canRead(FhevmType.euint8, m.dashesLeft, ctx.addr, who)).to.eq(false);
      }
      expect(await canRead(FhevmType.euint8, m.dashesLeft, ctx.addr, ctx.quarry)).to.eq(true);
    });

    it("the den, a dash and the dashes left cannot be publicly decrypted during the chase", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx, ethers.ZeroAddress, 2);
      await p.dash(Dir.N, Dir.W);
      const m = await p.state();
      for (const h of [m.den, m.dashesLeft]) {
        let refused = false;
        await fhevm.publicDecrypt([h]).catch(() => (refused = true));
        expect(refused).to.eq(true);
      }
    });

    it("a dash and a plain move look the same on chain: same event, same number of steps", async function () {
      const ctx = await deployQuarry();
      const a = await Play.start(ctx);
      const b = await Play.start(ctx);
      const ra = await a.move(Dir.N);
      const rb = await b.dash(Dir.N, Dir.W);
      const shape = (rc: typeof ra) =>
        rc.logs.map((l) => {
          const e = ctx.c.interface.parseLog(l);
          return e ? `${e.name}:${e.args.length}` : `acl`;
        });
      expect(shape(ra)).to.deep.eq(shape(rb));
      expect((await ctx.c.getStepHandles(a.id)).length).to.eq((await ctx.c.getStepHandles(b.id)).length);
    });

    it("a Quarry cannot dash more than the map allows by sending a second step every round", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      // LAB: den 18, 2 dashes. N+N then N+N would reach 2 at most; a third dash would be one more step north
      for (let r = 0; r < 3; r++) {
        await p.dash(Dir.W, Dir.E);
        await p.houndsStay();
        await p.settle();
      }
      expect(await p.dashesLeft()).to.eq(0);
      // two dashes spent (W,E twice back to 18), the third second step ignored: W only
      expect(await p.pos()).to.eq(17);
    });
  });

  describe("sniff answers after the end", function () {
    it("are secret during the chase and public once it ends, so anyone can check the house's hounds", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.move(Dir.HOLD);
      const m = await p.state();
      await p.hounds([Number(m.houndCells[0]), Number(m.houndCells[1]), Number(m.houndCells[2])], 0);
      const sniff = await ctx.c.getSniff(p.id, 1);
      let refused = false;
      await fhevm.publicDecrypt([sniff]).catch(() => (refused = true));
      expect(refused).to.eq(true);
      await p.settle();
      for (let r = 2; r <= Number(await ctx.c.rounds()); r++) await p.round(Dir.HOLD);
      expect((await p.state()).phase).to.eq(Phase.Ended);
      const out = await fhevm.publicDecrypt([sniff]);
      expect(Object.values(out.clearValues)[0]).to.eq(false); // hound 0 at 36 is 4 steps from 18: not near
    });
  });

  describe("replayed proofs", function () {
    it("cannot settle a round with the previous round's KMS proof", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.move(Dir.HOLD);
      await p.houndsStay();
      const old = await p.decryptRound();
      await p.settle();
      await p.move(Dir.HOLD);
      await p.houndsStay();
      await expect(ctx.c.connect(ctx.stranger).settleRound(p.id, old.abiEncodedClearValues, old.decryptionProof)).to.be
        .reverted;
    });

    it("cannot publish one chase's route with another chase's proof", async function () {
      const ctx = await deployQuarry();
      const a = await farm(ctx, ctx.house);
      const b = await Play.start(ctx);
      for (let r = 0; r < Number(await ctx.c.rounds()); r++) await b.round(Dir.HOLD);
      const proofA = await a.decryptRoute();
      await expect(ctx.c.connect(ctx.stranger).publishRoute(b.id, proofA.abiEncodedClearValues, proofA.decryptionProof))
        .to.be.reverted;
    });
  });

  describe("after the end", function () {
    it("nothing moves a finished chase", async function () {
      const ctx = await deployQuarry();
      const p = await farm(ctx, ctx.house);
      const inp = await fhevm.createEncryptedInput(ctx.addr, ctx.quarry.address).add8(Dir.N).add8(4).encrypt();
      await expect(
        ctx.c.connect(ctx.quarry).move(p.id, inp.handles[0], inp.handles[1], inp.inputProof),
      ).to.be.revertedWithCustomError(ctx.c, "WrongPhase");
      await expect(p.houndsStay()).to.be.revertedWithCustomError(ctx.c, "WrongPhase");
      await expect(ctx.c.claimTimeout(p.id)).to.be.reverted;
      expect((await p.state()).phase).to.eq(Phase.Ended);
    });
  });
});
