/**
 * One live round on a deployed Quarry: create a match, move, hounds stay and sniff, decrypt the round
 * through the relayer, settle it. Prints the time and gas of each step. The signer plays both sides,
 * so it must be the house. Run: npx hardhat run scripts/smoke.ts --network sepolia
 */
import { deployments, ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import type { Quarry } from "../types";

async function fees() {
  const block = await ethers.provider.getBlock("latest");
  const tip = 1_000_000n;
  return { maxPriorityFeePerGas: tip, maxFeePerGas: (block?.baseFeePerGas ?? 0n) * 3n + tip };
}

async function timed<T>(label: string, f: () => Promise<T>): Promise<T> {
  const t = Date.now();
  const out = await f();
  const gas = (out as { gasUsed?: bigint })?.gasUsed;
  console.log(`${label.padEnd(28)} ${((Date.now() - t) / 1000).toFixed(1)} s${gas ? `  gas ${gas}` : ""}`);
  return out;
}

/** The coprocessor computes encrypted results a few seconds after the block; retry until the handle is ready. */
async function ready<T>(f: () => Promise<T>, tries = 40): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await f();
    } catch (e) {
      if (i >= tries || !String(e).includes("not initialized")) throw e;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

/** Report a failed step and carry on, so one outage does not hide the rest of the timings. */
async function soft<T>(label: string, f: () => Promise<T>): Promise<T | undefined> {
  try {
    return await f();
  } catch (e) {
    const msg = (e as { _relayerApiError?: { message?: string } })._relayerApiError?.message ?? String(e);
    console.log(`${label.padEnd(28)} FAILED: ${msg.slice(0, 160)}`);
    return undefined;
  }
}

async function main() {
  await fhevm.initializeCLIApi();
  const [me] = await ethers.getSigners();
  const { address } = await deployments.get("Quarry");
  const c = (await ethers.getContractAt("Quarry", address)) as unknown as Quarry;
  console.log("Quarry", address, "balance", ethers.formatEther(await ethers.provider.getBalance(me.address)), "ETH");

  const created = await timed("createMatch", async () =>
    (await c.createMatch(ethers.ZeroAddress, await fees())).wait(),
  );
  const log = created!.logs.map((l) => c.interface.parseLog(l)).find((e) => e?.name === "MatchCreated");
  const id: bigint = log!.args.matchId;
  // public RPCs are load-balanced: wait until the node we read from has the block
  const at = async (phase: number, round = 1) => {
    for (;;) {
      const s = await c.getMatch(id);
      if (Number(s.phase) === phase && Number(s.round) === round) return s;
      await new Promise((r) => setTimeout(r, 1000));
    }
  };
  let m = await at(1);
  const den = await soft("user-decrypt den", () =>
    timed("user-decrypt den", () => ready(() => fhevm.userDecryptEuint(FhevmType.euint8, m.den, address, me))),
  );
  console.log("  match", id.toString(), "den", den?.toString());

  const inp = await timed("encrypt move", () => fhevm.createEncryptedInput(address, me.address).add8(4).encrypt());
  await timed("move", async () => (await c.move(id, inp.handles[0], inp.inputProof, await fees())).wait());

  m = await at(2);
  const cells = m.houndCells.map(Number) as [number, number, number];
  await timed("houndTurn + sniff", async () => (await c.houndTurn(id, cells, 0, await fees())).wait());
  const near = await soft("user-decrypt sniff", () =>
    timed("user-decrypt sniff", async () =>
      ready(async () => fhevm.userDecryptEbool(await c.getSniff(id, 1), address, me)),
    ),
  );
  console.log("  sniff near:", near);

  m = await at(3);
  const r = await soft("public-decrypt caught", () =>
    timed("public-decrypt caught", () => ready(() => fhevm.publicDecrypt([m.caught]))),
  );
  if (!r) return;
  await timed("settleRound", async () =>
    (await c.settleRound(id, r.abiEncodedClearValues, r.decryptionProof, await fees())).wait(),
  );
  m = await at(1, 2);
  console.log("  round now", m.round.toString(), "phase", m.phase.toString());
  console.log("balance after", ethers.formatEther(await ethers.provider.getBalance(me.address)), "ETH");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
