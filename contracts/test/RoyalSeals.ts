import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { Dir } from "@quarry/core";
import { Outcome, Play, TIMEOUT, deployQuarry, passTime, type Ctx } from "./helpers";
import type { RoyalSeals } from "../types";

async function deploySeals(ctx: Ctx) {
  const factory = await ethers.getContractFactory("RoyalSeals");
  const seals = (await factory.deploy(ctx.addr)) as unknown as RoyalSeals;
  await seals.waitForDeployment();
  return { seals, sealsAddr: await seals.getAddress() };
}

/** A chase on the lab map that ends in an escape, its route not yet published. */
async function escaped(ctx: Ctx) {
  const p = await Play.start(ctx);
  for (const d of [Dir.N, Dir.W, Dir.E, Dir.S, Dir.E, Dir.HOLD, Dir.HOLD, Dir.N]) await p.round(d);
  expect((await p.state()).outcome).to.eq(Outcome.Escaped);
  return p;
}

/** A chase that ends with a hound on the Quarry in round 2, its route not yet published. */
async function caught(ctx: Ctx) {
  const p = await Play.start(ctx);
  await p.move(Dir.HOLD);
  await p.hounds([34, 62, 63]);
  await p.settle();
  await p.move(Dir.HOLD);
  await p.hounds([18, 62, 63]);
  await p.settle();
  expect((await p.state()).outcome).to.eq(Outcome.Caught);
  return p;
}

async function cannotRead(handle: string, sealsAddr: string, who: Ctx["quarry"]) {
  try {
    await fhevm.userDecryptEuint(FhevmType.euint64, handle, sealsAddr, who);
    return false;
  } catch {
    return true;
  }
}

async function balanceOf(seals: RoyalSeals, sealsAddr: string, who: Ctx["quarry"]) {
  const h = await seals.confidentialBalanceOf(who.address);
  return fhevm.userDecryptEuint(FhevmType.euint64, h, sealsAddr, who);
}

describe("RoyalSeals", function () {
  before(function () {
    if (!fhevm.isMock) this.skip();
  });

  it("is an ERC-7984 token of whole seals", async function () {
    const ctx = await deployQuarry();
    const { seals } = await deploySeals(ctx);
    expect(await seals.name()).to.eq("Royal Seals");
    expect(await seals.symbol()).to.eq("SEAL");
    expect(await seals.decimals()).to.eq(0);
    expect(await seals.quarry()).to.eq(ctx.addr);
    // ERC-7984's interface id, as OpenZeppelin's IERC7984 defines it
    const iface = new ethers.Interface([
      "function name()",
      "function symbol()",
      "function decimals()",
      "function contractURI()",
      "function confidentialTotalSupply()",
      "function confidentialBalanceOf(address)",
      "function isOperator(address,address)",
      "function setOperator(address,uint48)",
      "function confidentialTransfer(address,bytes32,bytes)",
      "function confidentialTransfer(address,bytes32)",
      "function confidentialTransferFrom(address,address,bytes32,bytes)",
      "function confidentialTransferFrom(address,address,bytes32)",
      "function confidentialTransferAndCall(address,bytes32,bytes,bytes)",
      "function confidentialTransferAndCall(address,bytes32,bytes)",
      "function confidentialTransferFromAndCall(address,address,bytes32,bytes,bytes)",
      "function confidentialTransferFromAndCall(address,address,bytes32,bytes)",
    ]);
    let id = 0n;
    iface.forEachFunction((f) => (id ^= BigInt(f.selector)));
    expect(await seals.supportsInterface(ethers.toBeHex(id, 4))).to.eq(true);
  });

  it("pays an escape 20 to 51 seals, to the player, whoever claims", async function () {
    const ctx = await deployQuarry();
    const { seals, sealsAddr } = await deploySeals(ctx);
    const p = await escaped(ctx);
    await p.publishRoute();
    await expect(seals.connect(ctx.stranger).claim(p.id)).to.emit(seals, "SealsClaimed");
    const got = await balanceOf(seals, sealsAddr, ctx.quarry);
    expect(got >= 20n && got <= 51n).to.eq(true);
    expect(await seals.claimed(p.id)).to.eq(true);
  });

  it("pays a catch 1 to 8 seals", async function () {
    const ctx = await deployQuarry();
    const { seals, sealsAddr } = await deploySeals(ctx);
    const p = await caught(ctx);
    await p.publishRoute();
    await seals.claim(p.id);
    const got = await balanceOf(seals, sealsAddr, ctx.quarry);
    expect(got >= 1n && got <= 8n).to.eq(true);
  });

  it("lets only the player read the amount won", async function () {
    const ctx = await deployQuarry();
    const { seals, sealsAddr } = await deploySeals(ctx);
    const p = await escaped(ctx);
    await p.publishRoute();
    const rc = (await (await seals.connect(ctx.stranger).claim(p.id)).wait())!;
    const ev = rc.logs.map((l) => seals.interface.parseLog(l)).find((e) => e?.name === "SealsClaimed")!;
    const amount: string = ev.args.amount;
    expect(await fhevm.userDecryptEuint(FhevmType.euint64, amount, sealsAddr, ctx.quarry)).to.be.gte(20n);
    for (const who of [ctx.stranger, ctx.house]) {
      expect(await cannotRead(amount, sealsAddr, who)).to.eq(true);
      expect(await cannotRead(await seals.confidentialBalanceOf(ctx.quarry.address), sealsAddr, who)).to.eq(true);
    }
  });

  it("pays each chase once", async function () {
    const ctx = await deployQuarry();
    const { seals } = await deploySeals(ctx);
    const p = await escaped(ctx);
    await p.publishRoute();
    await seals.claim(p.id);
    await expect(seals.claim(p.id)).to.be.revertedWithCustomError(seals, "AlreadyClaimed");
  });

  it("refuses a chase that is still on, or whose route isn't checked yet", async function () {
    const ctx = await deployQuarry();
    const { seals } = await deploySeals(ctx);
    const live = await Play.start(ctx);
    await expect(seals.claim(live.id)).to.be.revertedWithCustomError(seals, "NotFinished");
    const p = await escaped(ctx);
    await expect(seals.claim(p.id)).to.be.revertedWithCustomError(seals, "RouteNotChecked");
    await expect(seals.claim(999)).to.be.revertedWithCustomError(seals, "NotFinished");
  });

  it("pays nothing for a chase that ended by timeout", async function () {
    const ctx = await deployQuarry();
    const { seals } = await deploySeals(ctx);
    const p = await Play.start(ctx);
    await passTime(TIMEOUT + 1);
    await ctx.c.claimTimeout(p.id);
    await p.publishRoute();
    await expect(seals.claim(p.id)).to.be.revertedWithCustomError(seals, "NoPrize");
  });

  it("moves seals between players without showing the amount", async function () {
    const ctx = await deployQuarry();
    const { seals, sealsAddr } = await deploySeals(ctx);
    const p = await escaped(ctx);
    await p.publishRoute();
    await seals.claim(p.id);
    const before = await balanceOf(seals, sealsAddr, ctx.quarry);
    const inp = await fhevm.createEncryptedInput(sealsAddr, ctx.quarry.address).add64(5).encrypt();
    await seals
      .connect(ctx.quarry)
      ["confidentialTransfer(address,bytes32,bytes)"](ctx.human.address, inp.handles[0], inp.inputProof);
    expect(await balanceOf(seals, sealsAddr, ctx.quarry)).to.eq(before - 5n);
    expect(await balanceOf(seals, sealsAddr, ctx.human)).to.eq(5n);
  });

  it("sends nothing, and says nothing, when a transfer is more than the balance", async function () {
    const ctx = await deployQuarry();
    const { seals, sealsAddr } = await deploySeals(ctx);
    const p = await caught(ctx);
    await p.publishRoute();
    await seals.claim(p.id);
    const before = await balanceOf(seals, sealsAddr, ctx.quarry);
    const inp = await fhevm.createEncryptedInput(sealsAddr, ctx.quarry.address).add64(1000).encrypt();
    // the transaction succeeds either way, so the chain can't tell a failed transfer from a real one
    await seals
      .connect(ctx.quarry)
      ["confidentialTransfer(address,bytes32,bytes)"](ctx.human.address, inp.handles[0], inp.inputProof);
    expect(await balanceOf(seals, sealsAddr, ctx.quarry)).to.eq(before);
  });
});
