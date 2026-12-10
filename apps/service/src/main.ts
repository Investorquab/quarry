import { FetchRequest, JsonRpcProvider, Wallet, formatEther } from "ethers";
import { HEATH } from "@quarry/core";
import { Decryptor, Phase, quarryContract, readMatch } from "@quarry/client";
import { loadConfig } from "./config.js";
import { Drip, DripLimiter } from "./drip.js";
import { createFhe } from "./fhe.js";
import { House } from "./house.js";
import { makeServer } from "./server.js";
import { HEAD_LAG, StatsIndexer } from "./stats.js";
import { EventArchive } from "./archive.js";
import { PackStore } from "./packs.js";

async function loop(name: string, ms: number, f: () => Promise<unknown>) {
  for (;;) {
    try {
      await f();
    } catch (e) {
      console.error(`[${name}]`, (e as Error).message?.slice(0, 300));
    }
    await new Promise((r) => setTimeout(r, ms));
  }
}

async function main() {
  const cfg = loadConfig();
  // no response cache: the house sends transactions back to back and must see fresh nonces and state
  // every RPC request gets 20 s: ethers' default is five minutes, long enough to stall a chase
  const rpc = new FetchRequest(cfg.rpcUrl);
  rpc.timeout = 20_000;
  const provider = new JsonRpcProvider(rpc, cfg.net.chainId, { cacheTimeout: -1, staticNetwork: true });
  // receipts and new blocks every second: the player waits on each of the house's transactions
  provider.pollingInterval = cfg.net.name === "localhost" ? 250 : 1000;
  const house = new Wallet(cfg.houseKey, provider);
  const dripWallet = cfg.dripKey === cfg.houseKey ? house : new Wallet(cfg.dripKey, provider);
  const contract = quarryContract(cfg.quarry, house);

  const onChainHouse: string = await contract.house();
  if (onChainHouse.toLowerCase() !== house.address.toLowerCase()) {
    throw new Error(`HOUSE_PRIVATE_KEY is ${house.address} but the contract's house is ${onChainHouse}`);
  }

  const fhe = await createFhe(cfg.net, cfg.rpcUrl, provider);
  // packs and names are kept on disk next to the service, one file per network and contract
  const packs = new PackStore(`${cfg.dataDir}/packs-${cfg.net.name}-${cfg.quarry.toLowerCase()}.json`);
  const houseBot = new House({
    map: HEATH,
    contract,
    provider,
    fhe,
    decryptor: new Decryptor(fhe, cfg.quarry, house),
    house: house.address,
    fromBlock: cfg.net.fromBlock,
    turnTimeout: Number(await contract.turnTimeout()),
    settleGraceS: cfg.net.name === "localhost" ? 3 : undefined,
    packs,
  });
  // every contract event, kept on disk: public RPCs forget logs after a day and a half
  const archive = new EventArchive(
    provider,
    cfg.quarry,
    cfg.net.fromBlock,
    `${cfg.dataDir}/events-${cfg.net.name}-${cfg.quarry.toLowerCase()}.json`,
    // one request per HTTP call: free plans refuse batches
    cfg.archiveRpcUrls.map(
      (u) => new JsonRpcProvider(u, cfg.net.chainId, { staticNetwork: true, batchMaxCount: 1, cacheTimeout: -1 }),
    ),
    cfg.net.name === "localhost" ? 0 : HEAD_LAG,
  );
  const stats = new StatsIndexer(contract, archive);
  const drip = new Drip(
    dripWallet,
    new DripLimiter(cfg.dripAmount, cfg.dripDailyCap, Date.now, cfg.dripPerIp),
    cfg.dripReserve,
  );

  // health is public and unauthenticated: read the balance at most every 15 s, not once per request
  let balance: { at: number; value: Promise<string> } | undefined;
  const houseBalance = () => {
    if (!balance || Date.now() - balance.at > 15_000) {
      const value = provider.getBalance(house.address).then(formatEther);
      balance = { at: Date.now(), value };
      value.catch(() => (balance = undefined));
    }
    return balance.value;
  };

  const server = makeServer({
    drip,
    stats,
    archive,
    corsOrigin: cfg.corsOrigin,
    trustProxy: cfg.trustProxy,
    house: house.address,
    onTurn: (id, hash, raw) => {
      const at = Date.now();
      console.log(`[house] match ${id}: move announced ${hash.slice(0, 10)}…${raw ? " (signed)" : ""}`);
      void houseBot.early(id, hash, raw).then(
        (why) => console.log(`[house] match ${id}: early turn ${why} after ${Date.now() - at} ms`),
        (e) => console.log(`[house] match ${id}: early turn failed: ${(e as Error).message?.slice(0, 200)}`),
      );
    },
    preview: (id) => houseBot.previews.get(id),
    packs,
    checkChase: async (id) => {
      const m = await readMatch(contract, BigInt(id));
      return {
        quarry: m.quarry,
        hounds: m.hounds,
        round: m.round,
        fresh: m.round === 1 && m.phase === Phase.QuarryTurn,
      };
    },
    health: async () => ({
      // the house loop ticks every second or two; a minute without one means it is stuck
      ok: Date.now() - houseBot.lastTick < 60_000,
      houseTickAgeS: Math.round((Date.now() - houseBot.lastTick) / 1000),
      chain: cfg.net.name,
      quarry: cfg.quarry,
      house: house.address,
      houseBalance: await houseBalance(),
      statsBlock: stats.stats.block,
    }),
  });
  server.listen(cfg.port, cfg.host, () =>
    console.log(`[service] ${cfg.net.name} ${cfg.quarry} on ${cfg.host}:${cfg.port}`),
  );

  void loop("house", cfg.pollMs, () => houseBot.tick());
  // safety net: if the house loop hasn't finished a pass in three minutes, something is wedged;
  // exit so the service manager starts a fresh process (chases resume from the chain)
  setInterval(() => {
    const age = Date.now() - houseBot.lastTick;
    if (age > 180_000) {
      console.error(`[house] loop stalled for ${Math.round(age / 1000)} s; restarting`);
      process.exit(1);
    }
  }, 30_000).unref();
  void loop("stats", Math.max(cfg.pollMs, 10_000), () => stats.update());
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
