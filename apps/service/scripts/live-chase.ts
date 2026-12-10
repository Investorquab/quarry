/**
 * Plays one whole chase on Sepolia as the Quarry against the live house hounds (the deployed service),
 * timing each step. Needs a funded key in PLAYER_PRIVATE_KEY. Run: pnpm --filter @quarry/service live
 */
import { JsonRpcProvider, Wallet, ZeroAddress } from "ethers";
import { Dir, HEATH, manhattan, movesFrom, quarryStep } from "@quarry/core";
import {
  Decryptor,
  Phase,
  SEPOLIA,
  encryptDen,
  encryptDirs,
  lowFees,
  quarryContract,
  readMatch,
  retry,
} from "@quarry/client";
import { createInstance, SepoliaConfig } from "@zama-fhe/relayer-sdk/node";
import type { Fhe } from "@quarry/client";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const t = () => Date.now();
const s = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

async function main() {
  const provider = new JsonRpcProvider(SEPOLIA.rpcUrl, SEPOLIA.chainId, { cacheTimeout: -1, staticNetwork: true });
  const me = new Wallet(process.env.PLAYER_PRIVATE_KEY!, provider);
  const fhe = (await createInstance({ ...SepoliaConfig, network: SEPOLIA.rpcUrl })) as unknown as Fhe;
  const c = quarryContract(SEPOLIA.quarry, me);
  const dec = new Decryptor(fhe, SEPOLIA.quarry, me);
  const decrypt = (h: string) => retry(() => dec.decryptOne(h), { tries: 40, waitMs: 3000 });

  let t0 = t();
  const den = await retry(() => encryptDen(fhe, SEPOLIA.quarry, me.address, Math.floor(Math.random() * 8)));
  const rc = await (await c.createMatch(ZeroAddress, den.handles[0], den.proof, await lowFees(provider))).wait();
  const id: bigint = rc!.logs
    .map((l: { topics: string[]; data: string }) => c.interface.parseLog(l))
    .find((e: { name?: string } | null) => e?.name === "MatchCreated")!.args.matchId;
  console.log(`match ${id} created in ${s(t() - t0)}, gas ${rc!.gasUsed}`);
  let m = await readMatch(c, id);
  while (m.phase !== Phase.QuarryTurn) m = await readMatch(c, id);
  t0 = t();
  let at = Number(await decrypt(m.den));
  console.log(`den ${at} decrypted in ${s(t() - t0)}`);

  for (;;) {
    m = await readMatch(c, id);
    if (m.phase === Phase.Ended) break;
    if (m.phase !== Phase.QuarryTurn) {
      await sleep(1500);
      continue;
    }
    const opts = movesFrom(HEATH, at, m.houndCells);
    const score = (d: Dir) =>
      Math.min(...m.houndCells.map((h) => manhattan(quarryStep(HEATH, at, d, m.houndCells), h)));
    const dir = [...opts, Dir.HOLD as Dir].reduce((a, b) => (score(b) > score(a) ? b : a));
    const roundStart = t();
    const enc = await retry(() => encryptDirs(fhe, SEPOLIA.quarry, me.address, [dir]));
    const tEnc = t() - roundStart;
    const r = await (await c.move(id, enc.handles[0], enc.handles[1], enc.proof, await lowFees(provider))).wait();
    const tMove = t() - roundStart - tEnc;
    at = quarryStep(HEATH, at, dir, m.houndCells);
    const round = m.round;
    while ((m = await readMatch(c, id)).round === round && m.phase !== Phase.Ended) await sleep(1500);
    console.log(
      `round ${round}: ${"NSWEH"[dir]} -> ${at}; encrypt ${s(tEnc)}, move tx ${s(tMove)} (gas ${r!.gasUsed}),` +
        ` hounds + settle ${s(t() - roundStart - tEnc - tMove)}, round total ${s(t() - roundStart)}`,
    );
  }
  t0 = t();
  while (!(m = await readMatch(c, id)).routeChecked) await sleep(2000);
  console.log(`ended: outcome ${m.outcome}, route published in ${s(t() - t0)}, legal ${m.routeLegal}`);
}

main().catch((e) => {
  console.error(String(e?.message ?? e).slice(0, 400));
  process.exit(1);
});
