import { HEATH, type GameMap } from "@quarry/core";

/** The constructor argument for Quarry.sol, built from a map in @quarry/core so both sides share one source. */
export interface QuarryConfig {
  walls: bigint;
  dens: [number, number, number, number, number, number, number, number];
  houndStarts: [number, number, number];
  rounds: number;
  coverRounds: number;
  dashes: number;
  sniffRadius: number;
  houndSteps: number;
  turnTimeout: number;
}

export const DEFAULT_TURN_TIMEOUT = 15 * 60;

export function configFor(map: GameMap = HEATH, turnTimeout = DEFAULT_TURN_TIMEOUT): QuarryConfig {
  return {
    walls: map.walls,
    dens: [...map.dens] as QuarryConfig["dens"],
    houndStarts: [...map.houndStarts] as QuarryConfig["houndStarts"],
    rounds: map.rounds,
    coverRounds: map.coverRounds.reduce((bits, r) => bits | (1 << r), 0),
    dashes: map.dashes,
    sniffRadius: map.sniffRadius,
    houndSteps: map.houndSteps,
    turnTimeout,
  };
}
