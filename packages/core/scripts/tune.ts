// Grid search over the balance levers. Prints capture rates for random and evasive quarries.
import { HEATH, balance, evasiveQuarry, randomQuarry, type GameMap } from "../src/index.js";
const games = Number(process.argv[2] ?? 600);
for (const houndSteps of [1, 2])
  for (const catchRadius of [0, 1])
    for (const sniffRadius of [1, 2])
      for (const rounds of [8, 10]) {
        const m: GameMap = { ...HEATH, houndSteps, catchRadius, sniffRadius, rounds };
        const r = balance(m, randomQuarry, games).caughtRate;
        const e = balance(m, evasiveQuarry, games).caughtRate;
        console.log(
          `steps=${houndSteps} catch=${catchRadius} sniff=${sniffRadius} rounds=${rounds}  random ${(r * 100).toFixed(0)}%  evasive ${(e * 100).toFixed(0)}%`,
        );
      }
