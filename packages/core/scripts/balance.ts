// Runs the balance simulation for the default map and prints capture rates.
import { HEATH, balance, evasiveQuarry, randomQuarry } from "../src/index.js";

const games = Number(process.argv[2] ?? 2000);
for (const [name, policy] of [
  ["random quarry", randomQuarry],
  ["evasive quarry", evasiveQuarry],
] as const) {
  const b = balance(HEATH, policy, games);
  console.log(
    `${name}: caught ${(b.caughtRate * 100).toFixed(1)}% of ${games}; by round ${b.byRound.slice(1).join(" ")}`,
  );
}
