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
      const theirs = await fhevm.createEncryptedInput(ctx.addr, ctx.stranger.address).add8(Dir.N).encrypt();
      await expect(ctx.c.connect(ctx.quarry).move(p.id, theirs.handles[0], theirs.inputProof)).to.be.reverted;
    });

    it("refuses a move encrypted for another contract", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      const other = await deployQuarry();
      const inp = await fhevm.createEncryptedInput(other.addr, ctx.quarry.address).add8(Dir.N).encrypt();
      await expect(ctx.c.connect(ctx.quarry).move(p.id, inp.handles[0], inp.inputProof)).to.be.reverted;
    });

    it("a stranger cannot replay the Quarry's own encrypted move", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      const inp = await fhevm.createEncryptedInput(ctx.addr, ctx.quarry.address).add8(Dir.N).encrypt();
      await expect(
        ctx.c.connect(ctx.stranger).move(p.id, inp.handles[0], inp.inputProof),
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
      const inp = await fhevm.createEncryptedInput(ctx.addr, ctx.quarry.address).add8(Dir.N).encrypt();
      await expect(ctx.c.connect(ctx.quarry).move(p.id, inp.handles[0], inp.inputProof)).to.be.revertedWithCustomError(
        ctx.c,
        "WrongPhase",
      );
      await expect(p.houndsStay()).to.be.revertedWithCustomError(ctx.c, "WrongPhase");
      await expect(ctx.c.claimTimeout(p.id)).to.be.reverted;
      expect((await p.state()).phase).to.eq(Phase.Ended);
    });
  });
});
