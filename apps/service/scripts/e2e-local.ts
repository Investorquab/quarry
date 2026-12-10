/**
 * End to end on a local Hardhat node: a brand-new guest key asks the service for gas, then plays a
 * whole chase against the house hounds the service runs, and checks the route the service publishes.
 *   1. cd contracts && npx hardhat node          (and deploy: npx hardhat deploy --network localhost)
 *   2. CHAIN=localhost DRIP_AMOUNT_ETH=1 pnpm --filter @quarry/service dev
 *   3. pnpm --filter @quarry/service e2e
 */
import { JsonRpcProvider, Wallet, ZeroAddress } from "ethers";
import { Dir, HEATH, quarryStep, movesFrom, manhattan } from "@quarry/core";
import {
  Decryptor,
  LOCALHOST,
  Outcome,
  Phase,
  encryptDen,
  encryptDirs,
  lowFees,
  quarryContract,
  readHistory,
  readMatch,
  trailFrom,
} from "@quarry/client";
import { createMockFhe } from "@quarry/client/mock";

const API = process.env.API ?? "http://127.0.0.1:8787";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const provider = new JsonRpcProvider(LOCALHOST.rpcUrl, LOCALHOST.chainId, { cacheTimeout: -1 });
  const guest = Wallet.createRandom().connect(provider);
  const drip = await (
    await fetch(`${API}/api/drip`, { method: "POST", body: JSON.stringify({ address: guest.address }) })
  ).json();
  console.log("drip", drip);
  if (!drip.ok) throw new Error("drip refused");

  const fhe = await createMockFhe(provider);
  const c = quarryContract(LOCALHOST.quarry, guest);
  const addr = LOCALHOST.quarry;
  const me = new Decryptor(fhe, addr, guest);
  const t0 = Date.now();

  const den = await encryptDen(fhe, addr, guest.address, Math.floor(Math.random() * 8));
  const rc = await (await c.createMatch(ZeroAddress, den.handles[0], den.proof, await lowFees(provider))).wait();
  const id: bigint = c.interface.parseLog(rc!.logs[rc!.logs.length - 1])!.args.matchId;
  let at = Number(await me.decryptOne((await readMatch(c, id)).den));
  console.log(`match ${id}, den ${at}`);

  for (;;) {
    const m = await readMatch(c, id);
    if (m.phase === Phase.Ended) break;
    if (m.phase !== Phase.QuarryTurn) {
      await sleep(300);
      continue;
    }
    // stay far from the hounds: pick the legal move that maximises the distance to the nearest one
    const options = movesFrom(HEATH, at, m.houndCells);
    const score = (d: Dir) =>
      Math.min(...m.houndCells.map((h) => manhattan(quarryStep(HEATH, at, d, m.houndCells), h)));
    const dir = [...options, Dir.HOLD as Dir].reduce((a, b) => (score(b) > score(a) ? b : a));
    const enc = await encryptDirs(fhe, addr, guest.address, [dir]);
    await (await c.move(id, enc.handles[0], enc.handles[1], enc.proof, await lowFees(provider))).wait();
    at = quarryStep(HEATH, at, dir, m.houndCells);
    const pos = Number(await me.decryptOne((await readMatch(c, id)).pos));
    if (pos !== at) throw new Error(`contract says ${pos}, rules say ${at}`);
    console.log(`round ${m.round}: moved ${"NSWEH"[dir]} to ${at}`);
  }

  // wait for the service to publish and check the route
  let m = await readMatch(c, id);
  while (!m.routeChecked) {
    await sleep(500);
    m = await readMatch(c, id);
  }
  const h = await readHistory(c, id, [...HEATH.houndStarts] as [number, number, number]);
  const trail = trailFrom(HEATH, h, new Map());
  console.log(
    `ended: ${Object.keys(Outcome)[m.outcome]} in round ${h.ended?.round}; route legal ${m.routeLegal};`,
    `route ${h.route?.den} -> ${h.route?.cells.join(" ")}; ${((Date.now() - t0) / 1000).toFixed(1)} s`,
  );
  if (!m.routeLegal) throw new Error("route not legal");
  if (h.route?.cells.at(-1) !== at) throw new Error("published route does not end where the guest is");
  if (m.outcome === Outcome.Escaped && !trail.possible.has(at)) throw new Error("trail lost the Quarry");
  const stats = await (await fetch(`${API}/api/stats`)).json();
  console.log("stats", stats);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
