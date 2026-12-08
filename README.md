# Quarry

A hide-and-seek chase where the hider's position is encrypted on chain with [Zama FHE](https://docs.zama.ai/protocol).

You are the Quarry, hiding on a small map. Three hounds hunt you in the open. Every move you make is
encrypted. The contract checks it is legal without ever seeing it, and nobody (not the hounds, not
the house, not someone reading the chain) learns where you are until the chase ends. Then your whole
route is published with a decryption proof, and the contract re-checks every step.

- **Play:** [quarry.185.7.81.139.sslip.io](https://quarry.185.7.81.139.sslip.io). No wallet needed: you get a funded guest key. You can also use your own wallet.
- **Contract (Sepolia):** [`0x4e0c68e4A34CE23E1321EaFAa32B32E1DD605fd7`](https://sepolia.etherscan.io/address/0x4e0c68e4A34CE23E1321EaFAa32B32E1DD605fd7)
- **Source:** [`contracts/contracts/Quarry.sol`](contracts/contracts/Quarry.sol)

## How a chase goes

- The map ("Heath") is 8×8 with walls. The contract draws your starting den from four, using
  encrypted on-chain randomness (`FHE.randEuint8`). Only you can decrypt it.
- Each round you move one square (north, south, west or east) or hold. The move is encrypted in your
  browser. Twice per chase you can **dash**: two secret steps in one turn. The dash itself is public;
  where it went is not.
- Then the hounds move, in the open, up to two squares each. One of them may **sniff**: the contract
  answers "within two squares of me or not", sealed so that only the hounds can read it.
- The contract then computes one public bit: did a hound land on you? It is decrypted with a KMS
  proof that the contract checks.
- At the end of rounds 3 and 6 your **cover breaks**: your square at that moment becomes public, with
  a proof.
- Survive 8 rounds and you escape. A hound on your square catches you.
- When the chase ends, the den and every step are publicly decrypted. `publishRoute` checks the
  proof and then each step in the clear: adjacent, not a wall, not a square a hound stood on that
  round.

The hounds are run by a "house" service, three bots with different styles. They play only on public
facts and their own sniff answers. Or **challenge a friend**: send a link, and your friend plays the
hounds from their own browser, with the same blindness.

## What is hidden from whom

|                                  | You                 | The hounds | Anyone else       | After the chase                            |
| -------------------------------- | ------------------- | ---------- | ----------------- | ------------------------------------------ |
| Your square each round           | yes                 | no         | no                | public: the route is published and checked |
| Your starting den                | yes                 | no         | no                | public                                     |
| A sniff's answer                 | you can work it out | yes        | no                | stays sealed                               |
| Caught or not, each round        | yes                 | yes        | yes, with a proof | public                                     |
| Your square after rounds 3 and 6 | yes                 | yes        | yes, with a proof | public                                     |
| Where the hounds are             | yes                 | yes        | yes               | public                                     |

The site's "How it's fair" page shows this live. It also has a **Try to find the Quarry** button,
which asks the Zama relayer to decrypt a live chase's position with a stranger's key. The relayer
refuses, because the contract's access list doesn't allow that key.

## How FHE is used

All in [`Quarry.sol`](contracts/contracts/Quarry.sol), on `@fhevm/solidity` 0.11:

- **Secret moves, checked blind.** `_step` takes the encrypted position and direction and computes
  the next cell with `FHE.select`. Edges, walls (an encrypted bit lookup into the wall mask) and
  hound squares are all refused in secret: an illegal move just holds, and nobody learns that it did.
  It runs the same operations whatever the direction, so the gas cost reveals nothing (tested: the
  HCU per move is identical for every direction).
- **Private answers.** A sniff is an `ebool` (`_within`: Manhattan distance on encrypted
  coordinates), shared with `FHE.allow` to the hounds only.
- **Public results with proofs.** "Caught" and the cover cells are marked
  `FHE.makePubliclyDecryptable`. Anyone fetches the decryption from the relayer and submits it;
  `FHE.checkSignatures` rejects anything the KMS didn't sign.
- **Faster rounds.** `settleAndMove` / `settleAndDash` settle the last round and make the next secret
  move in one transaction. Your browser already knows whether you were caught (it knows your square),
  so you can move as soon as the hounds land.
- **A provable ending.** The whole route is decrypted with one proof and re-checked step by step on
  chain, so a finished chase can be replayed and trusted.

## Repository

```
contracts/         Quarry.sol, Hardhat tests on the FHEVM mock, deploy script
packages/core      the game rules in plain TypeScript: map, moves, hound AI, trail, route check
packages/client    contract ABI, reads, encryption and decryption helpers (relayer SDK)
apps/service       the house: hounds' turns, settling, route publishing, gas drip, stats API
apps/web           the game (React + Vite)
deploy/            systemd unit, Caddyfile and the deploy guide
```

`packages/core` and the contract implement the same rules. A test plays a whole chase on both and
checks that they agree.

## Run it locally

Needs Node 22 and pnpm 10.

```bash
pnpm install
pnpm check            # build, lint, typecheck and every test
```

A local chain with the FHE mock, the house service and the site:

```bash
cd contracts && npx hardhat node                                   # terminal 1
cd contracts && npx hardhat deploy --network localhost             # terminal 2
cd apps/service && CHAIN=localhost pnpm dev                        # terminal 3
cd apps/web && VITE_CHAIN=localhost VITE_API=http://127.0.0.1:8787 pnpm dev
```

## Tests

- **Contract:** 71 tests on the FHEVM mock (`pnpm --filter @quarry/contracts test`). They cover
  moves, walls, dashes, sniff privacy, forged proofs, cover rounds, timeouts, the settle-and-move race,
  route publishing, and parity with `@quarry/core`.
- **Rules, client, service and web:** 60 unit tests (Vitest).

## Deploy

See [`deploy/README.md`](deploy/README.md). The service needs a house key (`HOUSE_PRIVATE_KEY`),
which signs the hounds' turns and funds guest players. The contract's owner makes it the house.

## License

MIT
