import { NET } from "./env";

/**
 * Who can read what, as the contract's access list sets it (Quarry.sol: FHE.allow and
 * makePubliclyDecryptable). Keep in step with the contract.
 */
export const HIDDEN: { what: string; cols: [string, string, string, string] }[] = [
  { what: "Your square, each round", cols: ["yes", "no", "no", "public: the route is published"] },
  { what: "Your den choice and dashes left", cols: ["yes", "no", "no", "public: the route shows them"] },
  {
    what: "A sniff's answer (near or not)",
    cols: ["you can work it out", "yes", "no", "public: anyone can check the hounds"],
  },
  { what: "Caught or not, each round", cols: ["yes", "yes", "yes, with a proof", "public"] },
  { what: "Your square after rounds 3 and 6", cols: ["yes", "yes", "yes, with a proof", "public"] },
  { what: "Where the hounds are", cols: ["yes", "yes", "yes", "public"] },
];

export const REPO = "https://github.com/Investorquab/quarry";
/** Contract tests in contracts/test, run on Zama's FHE mock. Keep in step with the suite. */
export const CONTRACT_TESTS = 117;

export const LINKS: { label: string; href: string; note?: string }[] = [
  ...(NET.explorer ? [{ label: "The contract on Etherscan", href: `${NET.explorer}/address/${NET.quarry}` }] : []),
  { label: "The contract source", href: `${REPO}/blob/main/contracts/contracts/Quarry.sol` },
  {
    label: "The contract tests",
    href: `${REPO}/tree/main/contracts/test`,
    note: `${CONTRACT_TESTS} tests, run with the FHE mock`,
  },
  { label: "The repository", href: REPO },
];
