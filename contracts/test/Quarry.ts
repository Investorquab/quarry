import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import {
  Dir,
  HEATH,
  Trail,
  checkRoute,
  distances,
  planHoundTurn,
  quarryStep,
  rng,
  sniffAnswer,
  type RouteStep,
} from "@quarry/core";
import {
  HOLD,
  LAB,
  NO_SNIFF,
  Outcome,
  Phase,
  Play,
  TIMEOUT,
  cannotDecrypt,
  deployQuarry,
  forgeWord,
  hcu,
  labWith,
  passTime,
} from "./helpers";
import { configFor } from "../scripts/config";

async function deployError(attempt: Promise<unknown>): Promise<string> {
  try {
    await attempt;
    return "";
  } catch (e) {
    return String((e as Error).message);
  }
}

describe("Quarry", function () {
  before(function () {
    if (!fhevm.isMock) this.skip();
  });

  // ------------------------------------------------------------ setup

  describe("setup", function () {
    it("stores the map and settings it was built with", async function () {
      const { c, house } = await deployQuarry();
      const cfg = configFor(LAB, TIMEOUT);
      expect(await c.walls()).to.eq(cfg.walls);
      expect(await c.rounds()).to.eq(8);
      expect(await c.coverRounds()).to.eq((1 << 3) | (1 << 6));
      expect(await c.dashes()).to.eq(2);
      expect(await c.sniffRadius()).to.eq(2);
      expect(await c.houndSteps()).to.eq(2);
      expect(await c.turnTimeout()).to.eq(TIMEOUT);
      expect((await c.getDens()).map(Number)).to.deep.eq([18, 18, 18, 18, 18, 18, 18, 18]);
      expect((await c.getHoundStarts()).map(Number)).to.deep.eq([36, 62, 63]);
      expect(await c.house()).to.eq(house.address);
    });

    it("deploys the Heath map from @quarry/core unchanged", async function () {
      const { c } = await deployQuarry(HEATH);
      expect(await c.walls()).to.eq(HEATH.walls);
      expect((await c.getDens()).map(Number)).to.deep.eq([...HEATH.dens]);
      expect((await c.getHoundStarts()).map(Number)).to.deep.eq([...HEATH.houndStarts]);
    });

    it("rejects a den on a wall", async function () {
      expect(await deployError(deployQuarry(labWith({ dens: [19, 18, 18, 18, 18, 18, 18, 18] })))).to.contain(
        "BadConfig",
      );
    });

    it("rejects a hound start on a wall or off the map", async function () {
      expect(await deployError(deployQuarry(labWith({ houndStarts: [37, 62, 63] })))).to.contain("BadConfig");
      expect(await deployError(deployQuarry(labWith({ houndStarts: [64, 62, 63] })))).to.contain("BadConfig");
    });

    it("rejects zero rounds and hounds that run three steps", async function () {
      expect(await deployError(deployQuarry(labWith({ rounds: 0 })))).to.contain("BadConfig");
      expect(await deployError(deployQuarry(labWith({ houndSteps: 3 })))).to.contain("BadConfig");
    });

    it("only the owner can change the house", async function () {
      const { c, owner, stranger } = await deployQuarry();
      await expect(c.connect(stranger).setHouse(stranger.address)).to.be.revertedWithCustomError(c, "NotOwner");
      await expect(c.connect(owner).setHouse(stranger.address)).to.emit(c, "HouseChanged").withArgs(stranger.address);
      expect(await c.house()).to.eq(stranger.address);
    });
  });

  // ------------------------------------------------------------ starting a match

  describe("createMatch", function () {
    it("starts in round 1 with the hounds at their starts and the dashes full", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      const m = await p.state();
      expect(m.quarry).to.eq(ctx.quarry.address);
      expect(m.hounds).to.eq(ctx.house.address);
      expect(m.phase).to.eq(Phase.QuarryTurn);
      expect(m.round).to.eq(1);
      expect(await p.dashesLeft()).to.eq(2);
      expect(m.houndCells.map(Number)).to.deep.eq([36, 62, 63]);
    });

    it("emits MatchCreated with the house as the hounds by default", async function () {
      const { c, addr, quarry, house } = await deployQuarry();
      const inp = await fhevm.createEncryptedInput(addr, quarry.address).add8(0).encrypt();
      await expect(c.connect(quarry).createMatch(ethers.ZeroAddress, inp.handles[0], inp.inputProof))
        .to.emit(c, "MatchCreated")
        .withArgs(1, quarry.address, house.address);
    });

    it("lets a human run the hounds", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx, ctx.human.address);
      expect((await p.state()).hounds).to.eq(ctx.human.address);
    });

    it("refuses a solo match when there is no house", async function () {
      const ctx = await deployQuarry();
      await ctx.c.connect(ctx.owner).setHouse(ethers.ZeroAddress);
      await expect(Play.start(ctx)).to.be.revertedWithCustomError(ctx.c, "NoHouse");
    });

    it("starts at the den the Quarry picked, readable by the Quarry only", async function () {
      const ctx = await deployQuarry(HEATH);
      for (let i = 0; i < 8; i++) {
        const p = await Play.start(ctx, ethers.ZeroAddress, i);
        expect(await p.pos()).to.eq(HEATH.dens[i]);
        const m = await p.state();
        expect(Number(await fhevm.userDecryptEuint(FhevmType.euint8, m.den, ctx.addr, ctx.quarry))).to.eq(
          HEATH.dens[i],
        );
      }
    });

    it("treats a den index past the last as the first den", async function () {
      const ctx = await deployQuarry(HEATH);
      for (const i of [8, 200, 255]) {
        const p = await Play.start(ctx, ethers.ZeroAddress, i);
        expect(await p.pos()).to.eq(HEATH.dens[0]);
      }
    });

    it("costs the same HCU whichever den is picked", async function () {
      const ctx = await deployQuarry(HEATH);
      const costs: number[] = [];
      for (const i of [0, 3, 7, 99]) {
        const inp = await fhevm.createEncryptedInput(ctx.addr, ctx.quarry.address).add8(i).encrypt();
        const rc = await (
          await ctx.c.connect(ctx.quarry).createMatch(ethers.ZeroAddress, inp.handles[0], inp.inputProof)
        ).wait();
        const cost = hcu(rc!);
        if (cost === undefined) this.skip();
        costs.push(cost!);
      }
      expect(new Set(costs).size).to.eq(1);
    });

    it("hides the den from the hounds and from strangers", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      const m = await p.state();
      expect(await cannotDecrypt(m.den, ctx.addr, ctx.house)).to.eq(true);
      expect(await cannotDecrypt(m.pos, ctx.addr, ctx.stranger)).to.eq(true);
    });
  });

  // ------------------------------------------------------------ secret moves

  describe("move", function () {
    const cases: [string, number, number][] = [
      ["north", Dir.N, 10],
      ["south", Dir.S, 26],
      ["west", Dir.W, 17],
      ["east into a wall (stays)", Dir.E, 18],
      ["hold", Dir.HOLD, 18],
      ["an unknown direction (holds)", 200, 18],
    ];
    for (const [name, dir, to] of cases) {
      it(`moves ${name}`, async function () {
        const ctx = await deployQuarry();
        const p = await Play.start(ctx);
        await p.move(dir);
        expect(await p.pos()).to.eq(to);
        expect(to).to.eq(dir > 4 ? 18 : quarryStep(LAB, 18, dir as Dir, LAB.houndStarts));
      });
    }

    it("stays put at the edge of the map", async function () {
      const ctx = await deployQuarry(labWith({ dens: [0, 0, 0, 0, 0, 0, 0, 0] }));
      let p = await Play.start(ctx);
      await p.move(Dir.N);
      expect(await p.pos()).to.eq(0);
      p = await Play.start(ctx);
      await p.move(Dir.W);
      expect(await p.pos()).to.eq(0);
    });

    it("cannot step onto a hound", async function () {
      const ctx = await deployQuarry(labWith({ houndStarts: [10, 62, 63] }));
      const p = await Play.start(ctx);
      await p.move(Dir.N);
      expect(await p.pos()).to.eq(18);
    });

    it("costs the same HCU whichever way it goes, legal or not", async function () {
      const ctx = await deployQuarry();
      const costs: number[] = [];
      for (const dir of [Dir.N, Dir.S, Dir.W, Dir.E, Dir.HOLD, 77]) {
        const p = await Play.start(ctx);
        const cost = hcu(await p.move(dir));
        if (cost === undefined) this.skip();
        costs.push(cost!);
      }
      console.log("      HCU per move:", costs[0]);
      expect(new Set(costs).size).to.eq(1);
    });

    it("only the Quarry can move", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      const inp = await fhevm.createEncryptedInput(ctx.addr, ctx.stranger.address).add8(0).add8(HOLD).encrypt();
      await expect(
        ctx.c.connect(ctx.stranger).move(p.id, inp.handles[0], inp.handles[1], inp.inputProof),
      ).to.be.revertedWithCustomError(ctx.c, "NotQuarry");
    });

    it("cannot move twice in one round", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.move(Dir.N);
      await expect(p.move(Dir.N)).to.be.revertedWithCustomError(ctx.c, "WrongPhase");
    });

    it("emits QuarryMoved without saying where, and hands the turn to the hounds", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      const inp = await fhevm.createEncryptedInput(ctx.addr, ctx.quarry.address).add8(Dir.N).add8(HOLD).encrypt();
      await expect(ctx.c.connect(ctx.quarry).move(p.id, inp.handles[0], inp.handles[1], inp.inputProof))
        .to.emit(ctx.c, "QuarryMoved")
        .withArgs(p.id, 1);
      expect((await p.state()).phase).to.eq(Phase.HoundTurn);
    });

    it("keeps the new position from the hounds", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.move(Dir.N);
      expect(await cannotDecrypt((await p.state()).pos, ctx.addr, ctx.house)).to.eq(true);
    });
  });

  describe("pre-encrypted packs", function () {
    // the web app encrypts all five directions twice while the player thinks, then sends just the
    // handle it needs: the unused ciphertexts never reach the chain, so nothing links two rounds
    it("accepts one move and one dash picked out of a ten-handle pack", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      const pack = async () => {
        const inp = fhevm.createEncryptedInput(ctx.addr, ctx.quarry.address);
        for (let i = 0; i < 10; i++) inp.add8(i % 5);
        return inp.encrypt();
      };
      let k = await pack();
      await (await ctx.c.connect(ctx.quarry).move(p.id, k.handles[Dir.N], k.handles[5 + HOLD], k.inputProof)).wait();
      expect(await p.pos()).to.eq(10);
      await p.houndsStay();
      await p.settle();
      k = await pack();
      await (await ctx.c.connect(ctx.quarry).move(p.id, k.handles[Dir.W], k.handles[5 + Dir.S], k.inputProof)).wait();
      expect(await p.pos()).to.eq(17);
      expect(await p.dashesLeft()).to.eq(1);
    });

    it("plays a whole chase from one proof: the den and all eight moves (88 values)", async function () {
      // the web app seals the whole chase before Start, so a phone never proves again mid-chase
      const ctx = await deployQuarry();
      const inp = fhevm.createEncryptedInput(ctx.addr, ctx.quarry.address);
      for (let i = 0; i < 80; i++) inp.add8(i % 5);
      for (let d = 0; d < 8; d++) inp.add8(d);
      const k = await inp.encrypt();
      const c = ctx.c.connect(ctx.quarry);
      await (await c.createMatch(ethers.ZeroAddress, k.handles[80 + 3], k.inputProof)).wait();
      const p = new Play(ctx, await ctx.c.matchCount());
      await (await c.move(p.id, k.handles[HOLD], k.handles[5 + HOLD], k.inputProof)).wait();
      await p.houndsStay();
      for (let t = 1; t < 8; t++) {
        const r = await p.decryptRound();
        await (
          await c.settleAndMove(
            p.id,
            r.abiEncodedClearValues,
            r.decryptionProof,
            k.handles[t * 10 + HOLD],
            k.handles[t * 10 + 5 + HOLD],
            k.inputProof,
          )
        ).wait();
        await p.houndsStay();
      }
      await p.settle();
      const m = await p.state();
      expect(m.phase).to.eq(Phase.Ended);
      expect(m.outcome).to.eq(Outcome.Escaped);
      expect(await c.getStepHandles(p.id)).to.have.length(16);
    });
  });

  describe("dash", function () {
    it("takes two secret steps in one turn and spends a dash", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.dash(Dir.N, Dir.W);
      expect(await p.pos()).to.eq(9);
      expect(await p.dashesLeft()).to.eq(1);
      expect(await ctx.c.getStepRounds(p.id)).to.deep.eq([1n, 1n]);
    });

    it("a plain move keeps the dashes, and says nothing either way", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      const rc = await p.move(Dir.N);
      expect(await p.dashesLeft()).to.eq(2);
      const ev = rc.logs.map((l) => ctx.c.interface.parseLog(l)).find((l) => l?.name === "QuarryMoved")!;
      expect(ev.args.length).to.eq(2);
      expect(await cannotDecrypt((await p.state()).dashesLeft, ctx.addr, ctx.house)).to.eq(true);
      expect(await cannotDecrypt((await p.state()).dashesLeft, ctx.addr, ctx.stranger)).to.eq(true);
    });

    it("runs out after two dashes: a third second step is silently ignored", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      for (let r = 0; r < 2; r++) {
        await p.dash(Dir.N, Dir.S);
        await p.houndsStay();
        await p.settle();
      }
      expect(await p.dashesLeft()).to.eq(0);
      await p.dash(Dir.N, Dir.W);
      expect(await p.pos()).to.eq(10);
      expect(await p.dashesLeft()).to.eq(0);
    });

    it("a dash into a wall stays put after the first step and still spends the dash", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.dash(Dir.HOLD, Dir.E);
      expect(await p.pos()).to.eq(18);
      expect(await p.dashesLeft()).to.eq(1);
    });

    it("costs the same HCU with a dash or without, with dashes left or not", async function () {
      const ctx = await deployQuarry();
      const costs: number[] = [];
      const p = await Play.start(ctx);
      for (const [a, b] of [
        [Dir.N, HOLD],
        [Dir.S, Dir.W],
        [Dir.E, Dir.E],
        [Dir.HOLD, Dir.N],
      ]) {
        const cost = hcu(await p.dash(a, b));
        if (cost === undefined) this.skip();
        costs.push(cost!);
        await p.houndsStay();
        await p.settle();
      }
      expect(new Set(costs).size).to.eq(1);
    });

    it("costs the same HCU whichever way it goes", async function () {
      const ctx = await deployQuarry();
      const costs: number[] = [];
      for (const [a, b] of [
        [Dir.N, Dir.W],
        [Dir.E, Dir.E],
        [Dir.HOLD, Dir.S],
      ]) {
        const p = await Play.start(ctx);
        const cost = hcu(await p.dash(a, b));
        if (cost === undefined) this.skip();
        costs.push(cost!);
      }
      console.log("      HCU per dash:", costs[0]);
      expect(new Set(costs).size).to.eq(1);
    });
  });

  // ------------------------------------------------------------ the hounds

  describe("houndTurn", function () {
    async function afterQuarry(map = LAB) {
      const ctx = await deployQuarry(map);
      const p = await Play.start(ctx);
      await p.move(Dir.HOLD);
      return { ctx, p };
    }

    it("only the hound controller can move the hounds", async function () {
      const { ctx, p } = await afterQuarry();
      await expect(p.hounds([36, 62, 63], NO_SNIFF, ctx.stranger)).to.be.revertedWithCustomError(ctx.c, "NotHounds");
      await expect(p.hounds([36, 62, 63], NO_SNIFF, ctx.quarry)).to.be.revertedWithCustomError(ctx.c, "NotHounds");
    });

    it("waits for the Quarry to move first", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await expect(p.houndsStay()).to.be.revertedWithCustomError(ctx.c, "WrongPhase");
    });

    it("moves the hounds in the open and emits where they went", async function () {
      const { ctx, p } = await afterQuarry();
      await expect(ctx.c.connect(ctx.house).houndTurn(p.id, [35, 54, 61], NO_SNIFF))
        .to.emit(ctx.c, "HoundsMoved")
        .withArgs(p.id, 1, [35, 54, 61], NO_SNIFF);
      const m = await p.state();
      expect(m.houndCells.map(Number)).to.deep.eq([35, 54, 61]);
      expect(m.phase).to.eq(Phase.Settling);
    });

    it("rejects a hound jumping three cells", async function () {
      const { ctx, p } = await afterQuarry();
      await expect(p.hounds([33, 62, 63]))
        .to.be.revertedWithCustomError(ctx.c, "IllegalHoundMove")
        .withArgs(0, 36, 33);
    });

    it("rejects a hound landing on a wall", async function () {
      const { ctx, p } = await afterQuarry();
      await expect(p.hounds([37, 62, 63])).to.be.revertedWithCustomError(ctx.c, "IllegalHoundMove");
    });

    it("rejects two straight steps through a wall", async function () {
      const { ctx, p } = await afterQuarry();
      await expect(p.hounds([38, 62, 63])).to.be.revertedWithCustomError(ctx.c, "IllegalHoundMove");
      await expect(p.hounds([52, 62, 63])).to.be.revertedWithCustomError(ctx.c, "IllegalHoundMove");
    });

    it("rejects a diagonal when both corners are walls, allows it when one is open", async function () {
      const { ctx, p } = await afterQuarry();
      await expect(p.hounds([45, 62, 63])).to.be.revertedWithCustomError(ctx.c, "IllegalHoundMove");
      await p.hounds([43, 62, 63]);
      expect((await p.state()).houndCells[0]).to.eq(43);
    });

    it("allows only one step when the map says so", async function () {
      const { ctx, p } = await afterQuarry(labWith({ houndSteps: 1 }));
      await expect(p.hounds([34, 62, 63])).to.be.revertedWithCustomError(ctx.c, "IllegalHoundMove");
      await p.hounds([35, 62, 63]);
    });

    it("rejects a sniffer that is not one of the three hounds", async function () {
      const { ctx, p } = await afterQuarry();
      await expect(p.hounds([36, 62, 63], 3)).to.be.revertedWithCustomError(ctx.c, "BadSniffer");
    });

    it("answers a sniff privately: only the hound controller can read it", async function () {
      const { ctx, p } = await afterQuarry();
      await expect(ctx.c.connect(ctx.house).houndTurn(p.id, [34, 62, 63], 0)).to.emit(ctx.c, "Sniffed");
      const h = await ctx.c.getSniff(p.id, 1);
      expect(await fhevm.userDecryptEbool(h, ctx.addr, ctx.house)).to.eq(true); // 34 is two from the den 18
      expect(await cannotDecrypt(h, ctx.addr, ctx.stranger, FhevmType.ebool)).to.eq(true);
      expect(await cannotDecrypt(h, ctx.addr, ctx.quarry, FhevmType.ebool)).to.eq(true);
    });

    it("says 'not near' when the Quarry is out of range", async function () {
      const { ctx, p } = await afterQuarry();
      await p.hounds([36, 62, 63], 0); // 36 is four from 18
      expect(await fhevm.userDecryptEbool(await ctx.c.getSniff(p.id, 1), ctx.addr, ctx.house)).to.eq(false);
      expect(sniffAnswer(LAB, 18, 36)).to.eq(false);
    });

    it("a human hound controller plays the same turn", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx, ctx.human.address);
      await p.move(Dir.HOLD);
      await expect(p.hounds([35, 62, 63])).to.be.revertedWithCustomError(ctx.c, "NotHounds");
      await p.hounds([35, 62, 63], 0, ctx.human);
      expect(await fhevm.userDecryptEbool(await ctx.c.getSniff(p.id, 1), ctx.addr, ctx.human)).to.eq(false);
    });
  });

  // ------------------------------------------------------------ settling

  describe("settleRound", function () {
    it("publishes 'not caught' and starts the next round", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.move(Dir.N);
      await p.hounds([35, 62, 63]);
      const r = await p.decryptRound();
      await expect(ctx.c.connect(ctx.stranger).settleRound(p.id, r.abiEncodedClearValues, r.decryptionProof))
        .to.emit(ctx.c, "RoundSettled")
        .withArgs(p.id, 1, false);
      const m = await p.state();
      expect(m.round).to.eq(2);
      expect(m.phase).to.eq(Phase.QuarryTurn);
    });

    it("ends the match when a hound lands on the Quarry", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.move(Dir.HOLD);
      await p.hounds([34, 62, 63]);
      await p.settle();
      await p.move(Dir.HOLD);
      await p.hounds([18, 62, 63]);
      const r = await p.decryptRound();
      await expect(ctx.c.settleRound(p.id, r.abiEncodedClearValues, r.decryptionProof))
        .to.emit(ctx.c, "MatchEnded")
        .withArgs(p.id, Outcome.Caught, 2);
      const m = await p.state();
      expect(m.phase).to.eq(Phase.Ended);
      expect(m.outcome).to.eq(Outcome.Caught);
    });

    it("rejects a forged result", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.move(Dir.HOLD);
      await p.hounds([34, 62, 63]);
      await p.settle();
      await p.move(Dir.HOLD);
      await p.hounds([18, 62, 63]);
      const r = await p.decryptRound();
      const forged = forgeWord(r.abiEncodedClearValues, 0, 0n); // claim "not caught"
      await expect(ctx.c.settleRound(p.id, forged, r.decryptionProof)).to.be.reverted;
    });

    it("rejects cleartexts of the wrong length", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.move(Dir.HOLD);
      await p.houndsStay();
      const r = await p.decryptRound();
      await expect(
        ctx.c.settleRound(p.id, r.abiEncodedClearValues + "00".repeat(32), r.decryptionProof),
      ).to.be.revertedWithCustomError(ctx.c, "BadCleartexts");
    });

    it("cannot settle before the hounds have moved", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.move(Dir.HOLD);
      await expect(ctx.c.settleRound(p.id, "0x", "0x")).to.be.revertedWithCustomError(ctx.c, "WrongPhase");
    });

    it("breaks the Quarry's cover at the end of round 3", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.round(Dir.N);
      await p.round(Dir.W);
      await p.move(Dir.HOLD);
      await p.houndsStay();
      const r = await p.decryptRound();
      expect(r.abiEncodedClearValues.length).to.eq(2 + 64 * 2);
      await expect(ctx.c.settleRound(p.id, r.abiEncodedClearValues, r.decryptionProof))
        .to.emit(ctx.c, "BrokeCover")
        .withArgs(p.id, 3, 9);
    });

    it("rejects a forged cover cell", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.round(Dir.HOLD);
      await p.round(Dir.HOLD);
      await p.move(Dir.HOLD);
      await p.houndsStay();
      const r = await p.decryptRound();
      await expect(ctx.c.settleRound(p.id, forgeWord(r.abiEncodedClearValues, 1, 0n), r.decryptionProof)).to.be
        .reverted;
    });

    it("lets the Quarry escape after the last round", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      for (let r = 1; r < 8; r++) await p.round(Dir.HOLD);
      await p.move(Dir.HOLD);
      await p.houndsStay();
      const r = await p.decryptRound();
      await expect(ctx.c.settleRound(p.id, r.abiEncodedClearValues, r.decryptionProof))
        .to.emit(ctx.c, "MatchEnded")
        .withArgs(p.id, Outcome.Escaped, 8);
    });
  });

  describe("settleAndMove / settleAndDash", function () {
    it("settles the round and makes the next move in one transaction", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.move(Dir.N);
      await p.houndsStay();
      const r = await p.decryptRound();
      const inp = await fhevm.createEncryptedInput(ctx.addr, ctx.quarry.address).add8(Dir.W).add8(HOLD).encrypt();
      await expect(
        ctx.c
          .connect(ctx.quarry)
          .settleAndMove(
            p.id,
            r.abiEncodedClearValues,
            r.decryptionProof,
            inp.handles[0],
            inp.handles[1],
            inp.inputProof,
          ),
      )
        .to.emit(ctx.c, "RoundSettled")
        .withArgs(p.id, 1, false)
        .and.to.emit(ctx.c, "QuarryMoved");
      const m = await p.state();
      expect(m.round).to.eq(2);
      expect(m.phase).to.eq(Phase.HoundTurn);
      expect(await p.pos()).to.eq(9);
    });

    it("only moves when someone already settled the round", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.move(Dir.N);
      await p.houndsStay();
      const r = await p.decryptRound();
      await p.settle(); // the house got there first
      const rc = await p.settleAndMove(Dir.W, r);
      const names = rc.logs.map((l) => ctx.c.interface.parseLog(l)?.name);
      expect(names).to.not.include("RoundSettled");
      expect(names).to.include("QuarryMoved");
      expect((await p.state()).phase).to.eq(Phase.HoundTurn);
      expect(await p.pos()).to.eq(9);
    });

    it("ends the match and drops the move when the Quarry was caught", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.move(Dir.HOLD);
      await p.hounds([34, 62, 63]);
      await p.settle();
      await p.move(Dir.HOLD);
      await p.hounds([18, 62, 63]);
      const steps = (await ctx.c.getStepHandles(p.id)).length;
      const rc = await p.settleAndMove(Dir.N);
      const names = rc.logs.map((l) => ctx.c.interface.parseLog(l)?.name);
      expect(names).to.include("MatchEnded");
      expect(names).to.not.include("QuarryMoved");
      const m = await p.state();
      expect(m.phase).to.eq(Phase.Ended);
      expect(m.outcome).to.eq(Outcome.Caught);
      expect((await ctx.c.getStepHandles(p.id)).length).to.eq(steps);
    });

    it("ends the match as an escape after the last round", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      for (let r = 1; r < 8; r++) await p.round(Dir.HOLD);
      await p.move(Dir.HOLD);
      await p.houndsStay();
      const r = await p.decryptRound();
      const inp = await fhevm.createEncryptedInput(ctx.addr, ctx.quarry.address).add8(Dir.N).add8(HOLD).encrypt();
      await expect(
        ctx.c
          .connect(ctx.quarry)
          .settleAndMove(
            p.id,
            r.abiEncodedClearValues,
            r.decryptionProof,
            inp.handles[0],
            inp.handles[1],
            inp.inputProof,
          ),
      )
        .to.emit(ctx.c, "MatchEnded")
        .withArgs(p.id, Outcome.Escaped, 8);
    });

    it("breaks cover on a cover round and moves on", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.round(Dir.N);
      await p.round(Dir.W);
      await p.move(Dir.HOLD);
      await p.houndsStay();
      const r = await p.decryptRound();
      const inp = await fhevm.createEncryptedInput(ctx.addr, ctx.quarry.address).add8(Dir.HOLD).add8(HOLD).encrypt();
      await expect(
        ctx.c
          .connect(ctx.quarry)
          .settleAndMove(
            p.id,
            r.abiEncodedClearValues,
            r.decryptionProof,
            inp.handles[0],
            inp.handles[1],
            inp.inputProof,
          ),
      )
        .to.emit(ctx.c, "BrokeCover")
        .withArgs(p.id, 3, 9);
      expect((await p.state()).round).to.eq(4);
    });

    it("settles and dashes, spending a dash", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.move(Dir.HOLD);
      await p.houndsStay();
      await p.settleAndDash(Dir.N, Dir.W);
      const m = await p.state();
      expect(m.round).to.eq(2);
      expect(await p.dashesLeft()).to.eq(1);
      expect(m.phase).to.eq(Phase.HoundTurn);
      expect(await p.pos()).to.eq(9);
    });

    it("with no dashes left, settles and takes only the first step", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.dash(Dir.HOLD, Dir.N);
      await p.houndsStay();
      await p.settleAndDash(Dir.HOLD, Dir.S);
      await p.houndsStay();
      await p.settleAndDash(Dir.W, Dir.N);
      expect((await p.state()).phase).to.eq(Phase.HoundTurn);
      expect(await p.pos()).to.eq(17);
      expect(await p.dashesLeft()).to.eq(0);
    });

    it("only the Quarry can use it", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.move(Dir.HOLD);
      await p.houndsStay();
      await expect(p.settleAndMove(Dir.N, undefined, ctx.stranger)).to.be.revertedWithCustomError(ctx.c, "NotQuarry");
      expect((await p.state()).phase).to.eq(Phase.Settling);
    });

    it("rejects a forged result", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.move(Dir.HOLD);
      await p.hounds([34, 62, 63]);
      await p.settle();
      await p.move(Dir.HOLD);
      await p.hounds([18, 62, 63]);
      const r = await p.decryptRound();
      const forged = { ...r, abiEncodedClearValues: forgeWord(r.abiEncodedClearValues, 0, 0n) };
      await expect(p.settleAndMove(Dir.N, forged)).to.be.reverted;
      expect((await p.state()).phase).to.eq(Phase.Settling);
    });

    it("cannot move before the hounds, or after the match ended", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.move(Dir.HOLD);
      await expect(
        p.settleAndMove(Dir.N, { abiEncodedClearValues: "0x", decryptionProof: "0x" } as never),
      ).to.be.revertedWithCustomError(ctx.c, "WrongPhase");
      await p.hounds([34, 62, 63]);
      await p.settle();
      await p.move(Dir.HOLD);
      await p.hounds([18, 62, 63]);
      const r = await p.decryptRound();
      await p.settle();
      await expect(p.settleAndMove(Dir.N, r)).to.be.revertedWithCustomError(ctx.c, "WrongPhase");
    });
  });

  // ------------------------------------------------------------ timeouts

  describe("claimTimeout", function () {
    it("is refused before the timeout", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await expect(ctx.c.claimTimeout(p.id)).to.be.revertedWithCustomError(ctx.c, "NotTimedOut");
    });

    it("ends the match against a Quarry that stalls", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await passTime(TIMEOUT + 1);
      await expect(ctx.c.connect(ctx.stranger).claimTimeout(p.id))
        .to.emit(ctx.c, "MatchEnded")
        .withArgs(p.id, Outcome.QuarryTimedOut, 1);
    });

    it("ends the match against hounds that stall", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.move(Dir.N);
      await passTime(TIMEOUT + 1);
      await ctx.c.claimTimeout(p.id);
      expect((await p.state()).outcome).to.eq(Outcome.HoundsTimedOut);
    });

    it("does not apply while a round is settling (anyone can settle)", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.move(Dir.N);
      await p.houndsStay();
      await passTime(TIMEOUT + 1);
      await expect(ctx.c.claimTimeout(p.id)).to.be.revertedWithCustomError(ctx.c, "WrongPhase");
    });
  });

  // ------------------------------------------------------------ the route

  describe("publishRoute", function () {
    async function finishedMatch() {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await p.round(Dir.N); // 10
      await p.dash(Dir.W, Dir.W); // 9, 8
      await p.houndsStay();
      await p.settle();
      await p.round(Dir.E); // 9 (cover breaks here)
      await p.round(Dir.S); // 17
      await p.round(Dir.E); // 18
      await p.round(Dir.E); // 18 (wall)
      await p.round(Dir.HOLD); // 18
      await p.round(Dir.N); // 10, escapes
      return { ctx, p };
    }

    it("cannot be published while the match is on", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await expect(ctx.c.publishRoute(p.id, "0x", "0x")).to.be.revertedWithCustomError(ctx.c, "WrongPhase");
    });

    it("publishes the den and every step, and checks them all on chain", async function () {
      const { ctx, p } = await finishedMatch();
      expect((await p.state()).outcome).to.eq(Outcome.Escaped);
      const r = await p.decryptRoute();
      // two steps a turn: the second repeats the first unless it was a dash
      const expected = [10, 10, 9, 8, 9, 9, 17, 17, 18, 18, 18, 18, 18, 18, 10, 10];
      const rounds = [1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8];
      await expect(ctx.c.connect(ctx.stranger).publishRoute(p.id, r.abiEncodedClearValues, r.decryptionProof))
        .to.emit(ctx.c, "RouteChecked")
        .withArgs(p.id, true, 18, expected, rounds);
      const m = await p.state();
      expect(m.routeChecked).to.eq(true);
      expect(m.routeLegal).to.eq(true);
    });

    it("agrees with the plaintext route check in @quarry/core", async function () {
      const { ctx, p } = await finishedMatch();
      const r = await p.decryptRoute();
      const values = Object.values(r.clearValues).map((v) => Number(v));
      const rounds = (await ctx.c.getStepRounds(p.id)).map(Number);
      const steps: RouteStep[] = values.slice(1).map((cell, i) => ({ round: rounds[i], cell }));
      const hounds = new Map<number, number[]>();
      for (const round of new Set(rounds)) {
        hounds.set(round, (await ctx.c.getHoundsAtRound(p.id, round)).map(Number));
      }
      expect(checkRoute(LAB, values[0], steps, hounds).ok).to.eq(true);
    });

    it("can be published only once", async function () {
      const { ctx, p } = await finishedMatch();
      await p.publishRoute();
      const r = await p.decryptRoute();
      await expect(ctx.c.publishRoute(p.id, r.abiEncodedClearValues, r.decryptionProof)).to.be.revertedWithCustomError(
        ctx.c,
        "AlreadyChecked",
      );
    });

    it("rejects a forged route", async function () {
      const { ctx, p } = await finishedMatch();
      const r = await p.decryptRoute();
      await expect(ctx.c.publishRoute(p.id, forgeWord(r.abiEncodedClearValues, 3, 2n), r.decryptionProof)).to.be
        .reverted;
      await expect(ctx.c.publishRoute(p.id, forgeWord(r.abiEncodedClearValues, 0, 8n), r.decryptionProof)).to.be
        .reverted;
    });

    it("is published after a catch too, and after a timeout with no steps", async function () {
      const ctx = await deployQuarry();
      const p = await Play.start(ctx);
      await passTime(TIMEOUT + 1);
      await ctx.c.claimTimeout(p.id);
      await expect(p.publishRoute()).to.emit(ctx.c, "RouteChecked").withArgs(p.id, true, 18, [], []);
    });
  });

  // ------------------------------------------------------------ the contract and @quarry/core agree

  describe("parity with @quarry/core", function () {
    it("a whole chase on Heath with the house hounds matches the plaintext rules", async function () {
      const ctx = await deployQuarry(HEATH);
      const p = await Play.start(ctx);
      const dist = distances(HEATH);
      const r = rng(7);
      const trail = new Trail(HEATH);
      let at = await p.pos();
      let used = 0;
      for (let round = 1; round <= HEATH.rounds; round++) {
        const m = await p.state();
        const hounds = m.houndCells.map(Number);
        // a second step every third round; with no dashes left the contract ignores it
        const a = Math.floor(r() * 5) as Dir;
        const b = (round % 3 === 2 ? Math.floor(r() * 4) : Dir.HOLD) as Dir;
        await p.dash(a, b);
        at = quarryStep(HEATH, at, a, hounds);
        if (b !== Dir.HOLD && used < HEATH.dashes) {
          at = quarryStep(HEATH, at, b, hounds);
          used++;
        }
        expect(await p.pos()).to.eq(at);
        expect(await p.dashesLeft()).to.eq(HEATH.dashes - used);
        trail.quarryMoved(hounds);
        expect(trail.states.has(at * 16 + used)).to.eq(true);

        const plan = planHoundTurn(HEATH, dist, hounds, trail);
        await p.hounds(plan.cells, plan.sniffer < 0 ? NO_SNIFF : plan.sniffer);
        if (plan.sniffer >= 0) {
          const near = await fhevm.userDecryptEbool(await ctx.c.getSniff(p.id, round), ctx.addr, ctx.house);
          expect(near).to.eq(sniffAnswer(HEATH, at, plan.cells[plan.sniffer]));
          trail.sniffed(plan.cells[plan.sniffer], near);
        }
        await p.settle();
        const after = await p.state();
        if (after.phase === BigInt(Phase.Ended)) {
          expect(after.outcome).to.eq(plan.cells.includes(at) ? Outcome.Caught : Outcome.Escaped);
          break;
        }
        expect(plan.cells.includes(at)).to.eq(false);
        trail.notCaught(plan.cells);
        if (HEATH.coverRounds.includes(round)) trail.brokeCover(at);
        expect(trail.states.has(at * 16 + used)).to.eq(true);
      }
      const r2 = await p.decryptRoute();
      await expect(ctx.c.publishRoute(p.id, r2.abiEncodedClearValues, r2.decryptionProof))
        .to.emit(ctx.c, "RouteChecked")
        .withArgs(
          p.id,
          true,
          (v: bigint) => HEATH.dens.includes(Number(v)),
          (v: unknown) => true,
          (v: unknown) => true,
        );
    });
  });
});
