import { Contract, hexlify, type ContractRunner } from "ethers";
import { WAGER_ABI } from "./abi.js";
import type { Encrypted, Fhe } from "./fhe.js";

export function wagerContract(address: string, runner: ContractRunner): Contract {
  return new Contract(address, WAGER_ABI, runner);
}

/** A chase's wager as the ChaseWager contract keeps it. Stakes are handles only their own player can read. */
export interface WagerState {
  quarryStake: string;
  houndsStake: string;
  quarryIn: boolean;
  houndsIn: boolean;
  settled: boolean;
}

export async function readWager(c: Contract, matchId: bigint): Promise<WagerState> {
  const [quarryStake, houndsStake, quarryIn, houndsIn, settled] = await c.getWager(matchId);
  return { quarryStake, houndsStake, quarryIn, houndsIn, settled };
}

/** Encrypt a stake of `amount` seals for the wager contract. Nobody but the player learns the number. */
export async function encryptStake(fhe: Fhe, wager: string, user: string, amount: bigint): Promise<Encrypted> {
  const input = fhe.createEncryptedInput(wager, user);
  input.add64(amount);
  const out = await input.encrypt();
  return { handles: [hexlify(out.handles[0])], proof: hexlify(out.inputProof) };
}
