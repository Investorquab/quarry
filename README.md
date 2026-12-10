# Quarry

**Hide on the map. Prove you were never cheated.**

A hide-and-seek chase on Sepolia where the hider's position is encrypted with
[Zama FHE](https://docs.zama.ai/protocol). Nobody (not the hounds, not our server, not anyone
reading the chain) can see where you are. The contract still checks every move you make. When the
chase ends, your whole route is published with a decryption proof and re-checked on chain.

[![check](https://github.com/Investorquab/quarry/actions/workflows/check.yml/badge.svg)](https://github.com/Investorquab/quarry/actions/workflows/check.yml)
![license](https://img.shields.io/badge/license-MIT-blue)
![network](https://img.shields.io/badge/network-Sepolia-purple)

|                            |                                                                                                                                                                |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Play**                   | [quarry.185.7.81.139.sslip.io](https://quarry.185.7.81.139.sslip.io). No wallet needed: a guest key with free test gas, or bring your own wallet               |
| **Contract (Sepolia)**     | [`0xf4cb0B6094d817B02F6EB5dA1E203e2bA7aA65C2`](https://sepolia.etherscan.io/address/0xf4cb0B6094d817B02F6EB5dA1E203e2bA7aA65C2)                                |
| **Royal Seals (ERC-7984)** | [`0xBe29FEDEea9017fc8C50FD69390B9a04C65F1a32`](https://sepolia.etherscan.io/address/0xBe29FEDEea9017fc8C50FD69390B9a04C65F1a32)                                |
| **Secret wagers**          | [`0x2bB05D19127507C2887DB0CfB9F711c3310Acf11`](https://sepolia.etherscan.io/address/0x2bB05D19127507C2887DB0CfB9F711c3310Acf11)                                |
| **Source**                 | [`Quarry.sol`](contracts/contracts/Quarry.sol), [`RoyalSeals.sol`](contracts/contracts/RoyalSeals.sol), [`ChaseWager.sol`](contracts/contracts/ChaseWager.sol) |
| **Tests**                  | 117 contract tests on the FHEVM mock, 104 unit tests, run on every push                                                                                        |

![Playing a chase: the hounds of the Royal Hunt, the move pad, and the squares the hounds think you could be on](docs/screenshots/play.png)

## Contents

- [Why this needs FHE](#why-this-needs-fhe)
- [How a chase goes](#how-a-chase-goes)
- [The Royal Hunt](#the-royal-hunt)
- [Play together](#play-together)
- [Royal Seals: a confidential prize](#royal-seals-a-confidential-prize)
- [What is hidden from whom](#what-is-hidden-from-whom)
- [How FHE is used](#how-fhe-is-used)
- [Architecture](#architecture)
- [Trust model and audit](#trust-model-and-audit)
- [Tests](#tests)
- [Judge guide: five minutes](#judge-guide-five-minutes)
- [Run it locally](#run-it-locally)
- [Deploy](#deploy)
- [Limits](#limits)

## Why this needs FHE

Hide-and-seek is impossible on a public blockchain: every value in a contract's storage is readable,
so the hider's position would be visible to anyone. The usual workarounds give something up:

- **Commit-reveal** hides the position, but then nobody can check a move until the end, so a cheater
  only gets caught after the game.
- **A trusted server** keeps the secret and checks the moves, but then you have to trust the server.

With FHE the contract computes on the encrypted position directly. It checks each move against walls,
edges and hounds while the move is happening, tells the hounds only what the rules let them know, and
reveals one bit per round with a proof. The secret never leaves encryption until the rules say so.

## How a chase goes

![A round: you move in secret, the hounds move and sniff, one bit is revealed](docs/screenshots/round.png)

| Rule           | What happens                                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **The map**    | Heath: 8×8 squares, with thickets and cliffs you can't cross.                                                             |
| **Your den**   | You pick one of eight dens. Your choice is encrypted in your browser: nobody else learns which.                           |
| **Your turn**  | Step north, south, west or east, or hold. The move is encrypted in your browser.                                          |
| **Dash**       | Twice a chase, take two secret steps in one turn. Nobody sees when you dash, or how many you have left.                   |
| **The hounds** | They move in the open, up to two squares each. One may **sniff**: are you within two squares? Only they learn the answer. |
| **Each round** | One public bit: did a hound land on you? Decrypted with a KMS proof the contract checks.                                  |
| **Cover**      | At the end of rounds 3 and 6 your square is shown to everyone, once.                                                      |
| **The end**    | A hound lands on you and you're caught. Survive 8 rounds and you escape.                                                  |

When the chase ends, the den and every step are publicly decrypted with one proof. `publishRoute`
checks the proof, then replays the route in the clear: each step a hold, or one step to an open square
that no hound stood on that round. Every chase has a replay page that draws the route and shows the
check.

The hounds' sniff answers become public when the chase ends too. The replay page then replays the
house hounds' published plan in your browser, round by round, from public facts only: if every move
matches, the house could not have used your hidden square.

![The replay of a finished chase: every step ticked as checked on chain](docs/screenshots/replay.png)

## The Royal Hunt

![The Baron, the Duchess and the Warden](docs/screenshots/hounds.png)

The house hounds are three bots, each with its own way of hunting. They are written in
[`packages/core/src/hounds.ts`](packages/core/src/hounds.ts):

- **The Baron** (crown) charges at your freshest scent. Easy to bait, hard to shake.
- **The Duchess** (tiara) cuts off the far corner of wherever you might be.
- **The Warden** (lantern) holds the gap between the others, and listens.

They play only on what any hound player could know: where they stand, the squares shown when your
cover broke, and their own sniff answers. Or **challenge a friend**: send a link, and your friend plays
the hounds from their own browser, just as blind. Friend chases rank the hunter on the leaderboard;
only chases against the house rank the hider, so an easy friend can't be used to farm escapes.

## Play together

| Mode                   | How it works                                                                                                                                                                                                                                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Challenge a friend** | You play the hounds against a friend. Send the link; when they accept, your hunt opens by itself. You see only what a hound may: the sniff answers.                                                                                                                                                                |
| **Hunt together**      | Up to four players hide on the same map from the same three hounds. Each round the house waits until everyone has moved, then plans one move against all of them at once and plays it in every chase. Caught players are out, the rest play on, and whoever lasts longest wins. Nobody sees anybody else's square. |
| **Profiles**           | Every player has a page: name, record, the friends they hunted, packs won, and nine challenges counted from public results.                                                                                                                                                                                        |

A pack needs no new contract: each player plays an ordinary chase, checked like a solo one. The
service holds who is in which pack, and every join, start and name is signed by the player's key,
so nobody can join or name someone else. A player who doesn't move within 90 seconds is dropped
from the pack and plays on alone against the house, so walking away never wins anything.

A guest key lives in the browser. To play as the same player elsewhere, copy the profile code from
the account menu and paste it on the other device, or switch to a wallet at any time.

## Royal Seals: a confidential prize

Finish a chase and the contract has checked your route, and you can claim **Royal Seals**, an
[ERC-7984](https://eips.ethereum.org/EIPS/eip-7984) confidential token built on OpenZeppelin's
`ERC7984` ([`RoyalSeals.sol`](contracts/contracts/RoyalSeals.sol)).

- **The amount is secret.** It is drawn on chain with `FHE.randEuint64`: 20 to 51 seals for an
  escape, 1 to 8 for a catch. Only you can decrypt what you won and what you hold; everyone else sees
  an encrypted number.
- **Nobody decides who wins.** Anyone can call `claim(chaseId)`. The token reads the result from the
  Quarry contract and pays the chase's player, once, and only if the chase was against the house
  hounds and ended in an escape or a catch with its route published and checked. A chase that ended
  by timeout pays nothing, and so does one where you or a friend ran the hounds: they could simply
  let you escape.
- **Seals move in secret too.** `confidentialTransfer` sends an encrypted amount; a transfer larger
  than your balance sends nothing, and the chain can't tell it apart from a real one.

Claim from the end-of-chase screen. Your balance is on your profile (account menu, then "My profile,
seals and challenges"), opened in your browser only.

### Secret wagers

Two friends can stake seals on a challenge chase ([`ChaseWager.sol`](contracts/contracts/ChaseWager.sol)).

- **Each stake is secret.** You stake an encrypted number. Only you can read it; your friend sees only
  that you staked.
- **Only the smaller stake is at risk.** The contract works out `FHE.min` of the two stakes under
  encryption. The winner takes that much from the loser, and any extra goes back to whoever put it in.
  Nobody learns either stake, or how much changed hands, except the two players for their own balances.
- **The chase decides.** Anyone can call `settle(chaseId)` once the chase has ended and its route is
  checked. The Quarry wins with a legal escape or when the hounds time out; otherwise the hounds win.
  If only one side staked, the stake goes back. Each chase pays out once.
- **Bluffs are allowed.** Staking more than you hold stakes nothing, and the chain can't tell it apart
  from a real stake.

Staking is open in round 1 of a challenge chase, from the panel beside the board. The first stake asks
once to let the wager contract move your seals (an ERC-7984 operator, for 30 days).

## What is hidden from whom

![Who sees what](docs/screenshots/who-sees-what.png)

The access list in [`Quarry.sol`](contracts/contracts/Quarry.sol) (`FHE.allow` and
`FHE.makePubliclyDecryptable`) enforces this table, not the website. The site's **Try to find the
Quarry** button proves it live: a fresh key signs a real request to decrypt a playing chase's position
and sends it to Zama's relayer, which refuses it because the contract never allowed that key.

## How FHE is used

All of the game logic below runs in [`Quarry.sol`](contracts/contracts/Quarry.sol), on
`@fhevm/solidity` 0.11.

| Operation                                     | What it does in Quarry                                                                             |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `FHE.select` over `eq`                        | puts the player in the den they picked, from their encrypted choice of eight                       |
| `FHE.fromExternal`                            | takes the encrypted move from the browser, with a proof the player made the ciphertext             |
| `FHE.select`, `eq`, `and`, `shr`, `shl`, `or` | work out the next square under encryption; walls, edges and hounds hold the player in place        |
| `FHE.le` on encrypted distances               | answers a sniff: is the hider within two squares of this hound?                                    |
| `FHE.allow`                                   | lets only the player read their square, and only the hounds read a sniff                           |
| `FHE.makePubliclyDecryptable`                 | marks the one public bit a round, the cover squares, and at the end the den, route and sniffs      |
| `FHE.checkSignatures`                         | accepts a decrypted result only with the Zama KMS signatures over exactly those handles and values |

**A secret move, checked blind.** The next square is computed with `FHE.select`, and the same
operations run whatever the direction, legal or not. A test checks that every direction costs the same
HCU, so neither the result nor the gas cost reveals where you went:

```solidity
euint8 cand = FHE.or(FHE.shl(ny, 3), nx);
euint64 wallBit = FHE.and(FHE.shr(FHE.asEuint64(walls), cand), 1);
ebool blocked = FHE.ne(wallBit, 0);
ebool onHound = FHE.or(FHE.or(FHE.eq(cand, hounds[0]), FHE.eq(cand, hounds[1])), FHE.eq(cand, hounds[2]));
return FHE.select(FHE.or(blocked, onHound), p, cand);
```

**One public bit per round.** After the hounds move, the contract computes "caught" on the encrypted
position and marks only that bit as publicly decryptable:

```solidity
ebool caught = FHE.or(FHE.or(FHE.eq(m.pos, cells[0]), FHE.eq(m.pos, cells[1])), FHE.eq(m.pos, cells[2]));
FHE.allowThis(caught);
FHE.makePubliclyDecryptable(caught);
```

**Faster rounds.** Anyone can settle a round by submitting the decrypted bit with its proof. The
player's browser already knows whether they were caught (it knows their square), so as soon as the
hounds land it lets them move. `settleAndMove` then settles the last round and make
the next secret move in one transaction. That saves a block per round, and it handles the race with
the house: if the round was already settled, it only moves.

**Moving ahead of the chain.** A round can't be faster than one block plus the KMS decryption, but
the player doesn't have to wait for it:

- The browser sends its signed move to the house as it broadcasts it. The house plans the hounds'
  reply at once from the public history (it never needs the move itself), publishes the squares it
  chose (0.2 to 0.3 s after the move in our local tests), and sends its turn with a lower tip so it
  lands in the same block, just after the move.
- The player's browser knows their own square, so it knows right away whether that reply misses
  them. If it does, the next round opens on screen at once: the player chooses while the chain
  catches up, and their move goes out the moment the contract is ready for it.
- In a pack, the house plans the shared hounds as soon as every player still in has announced their
  move, without waiting for any of them to be mined.

**Sealing the whole chase before it starts, without leaking it.** Encrypting a move takes a
zero-knowledge proof made in the browser: about 14 s on a server's CPU whether it covers 2 values or
88, and longer on a phone. So the browser seals the whole chase in one proof as soon as the app opens:
the eight den choices and every direction for all eight rounds (88 values, 704 of an input's 2048
bits), in a Web Worker while the player reads the page and picks a den. Nothing is proved during the
chase. A handle
records its position in the proof's list, so a fixed order would tell anyone reading the transaction
which direction was played. The values are placed in a random order that only the browser knows (a
Fisher–Yates shuffle over `crypto.getRandomValues`), so the handle a move uses says nothing about it.

**Showing your own square at once.** The browser knows where each of your moves takes you, so it
works it out with the contract's own rule (`turnResult`) and draws it without waiting for a
decryption. It still decrypts your square in the background, and the chain's answer wins if they ever
disagree. A chase opened on another device decrypts first, as before.

**A provable ending.** `publishRoute` checks one KMS proof over the den and every step, then re-checks
each step in the clear against the hounds' squares of that round. A finished chase can be replayed and
trusted, though nobody saw it live.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    W[Web app<br/>React + Vite]
    SDK[Zama relayer SDK<br/>encrypt, userDecrypt]
  end
  subgraph Sepolia
    Q[Quarry.sol<br/>FHEVM]
  end
  R[Zama relayer<br/>and KMS]
  S[House service<br/>Node]
  W --> SDK
  SDK -- encrypted move + proof --> Q
  W -- settleAndMove, publicDecrypt proof --> Q
  SDK <-->|decrypt own square| R
  S -- hounds' turn, settle, publishRoute --> Q
  S <-->|sniff answers, public results| R
  S -- free test gas, stats API --> W
```

One round, against the house hounds:

```mermaid
sequenceDiagram
  participant P as Player's browser
  participant Q as Quarry.sol
  participant H as House hounds
  participant K as Relayer / KMS
  P->>Q: move(encrypted direction)
  Q-->>Q: next square under FHE
  H->>Q: houndTurn(cells, sniffer)
  Q-->>Q: caught = pos == a hound (encrypted)
  P->>K: publicDecrypt(caught)
  K-->>P: cleartext + signatures
  P->>Q: settleAndMove(result, proof, next encrypted move)
  Q-->>Q: checkSignatures, next round
```

| Package                              | What it is                                                                            |
| ------------------------------------ | ------------------------------------------------------------------------------------- |
| [`contracts`](contracts)             | `Quarry.sol`, Hardhat tests on the FHEVM mock, deploy script                          |
| [`packages/core`](packages/core)     | the rules in plain TypeScript: map, moves, the hounds' AI, the trail, the route check |
| [`packages/client`](packages/client) | contract ABI and reads, encryption and decryption helpers around the relayer SDK      |
| [`apps/service`](apps/service)       | the house: hounds' turns, settling, route publishing, the gas drip, the stats API     |
| [`apps/web`](apps/web)               | the game                                                                              |
| [`deploy`](deploy)                   | systemd unit, Caddyfile and the deploy guide                                          |

`packages/core` and the contract implement the same rules, and a test plays a whole chase on both and
checks that they agree.

## Trust model and audit

**You have to trust** Zama's FHE and its key management network, to keep secrets secret and sign only
true answers, and the contract, whose source is here.

**You don't have to trust our server.** It plays the house hounds and can read only what a human
hound player could: the sniff answers. It can't read your square, and it can't invent a result,
because the contract needs the KMS signatures. After the chase, anyone can replay its hounds from
public facts and check they followed the published plan. If either side stalls past the 15-minute turn timeout,
anyone can end the chase against it.

We attacked our own build before submission: the contracts, the API, the web app under a failing
network, and a tampered server. [`audit.md`](audit.md) lists the 10 issues we found, how we exploited
each one, the fixes, how we attacked them again, what we did not test and the risks we accept. The
attacks stay in the test suites (`contracts/test/security/`, `apps/service/test/security/`).

Quarry has been internally audited only, not by a third party.

**Where randomness comes from.** Quarry is a game of hidden movement, not of dice: the outcome comes
from your choices and the hounds', so there is no random draw a server could bias.

- **Your den** is your own choice, encrypted in your browser. The picker starts on a random den, and
  "pick one at random" draws another, both with `crypto.getRandomValues`. The contract never learns which.
- **The house hounds** don't use randomness at all. Their moves follow from public facts only, which is
  what lets anyone replay them after the chase and check they played fair.
- **Royal Seals** are drawn on chain with `FHE.randEuint64`: the amount is random and encrypted, and
  only the winner can read it.

## Tests

```bash
pnpm check   # build, lint, typecheck and every test; runs in CI on every push
```

- **117 contract tests** on the FHEVM mock (`pnpm --filter @quarry/contracts test`):
  - moves: every direction, edges, walls, stepping onto a hound;
  - equal HCU cost for every direction, legal or not;
  - your den: picked under encryption, unreadable by others, the same FHE cost whichever den;
  - dashes: hidden (a dash and a move look the same on chain), an encrypted count stops a third;
  - hound moves: reach, walls, corners;
  - sniff privacy: only the hounds can decrypt;
  - den privacy: hidden from hounds and strangers;
  - forged results and forged cover squares are rejected;
  - settle-and-move: the race with the house, a catch drops the move, the last round;
  - timeouts;
  - route publishing: forged, twice, after a timeout;
  - a whole chase agrees with `@quarry/core`;
  - Royal Seals: payout ranges, only the player can read the amount, one claim per chase, no prize
    for a timeout, an unchecked route or hounds the player ran, confidential transfers, an overdrawn
    transfer sends nothing;
  - secret wagers: the matched stake goes to the winner, a lone stake comes back, each stake is
    readable by its owner only; refused for house chases, strangers, a second stake, a stake after
    round 1, a payout before the route check or twice, a missing operator, a borrowed encrypted input;
  - the audit's attacks: borrowed or replayed encrypted inputs, replayed KMS proofs, reading the fox
    as the hounds, acting on a finished chase, sniff answers kept secret until the end.
- **104 unit tests** (Vitest):
  - the rules and the hounds' AI;
  - client helpers, including the shuffled whole-chase seal, the den sealed with the moves, and a turn worked out
    in the browser exactly as the contract does;
  - the house hound check: a chase played to plan matches, a hound that leaves the plan is named;
  - the service: drip limits and reserve, leaderboard, settle grace, the house's moves, packs and names,
    the event archive (pruned blocks, fallback RPCs, retrying skipped blocks, a restart);
  - the audit's API attacks: request floods, spoofed proxy headers, oversized bodies;
  - an archived history that disagrees with the contract is refused;
  - the web app: the coach, error messages, the result card, pack rankings.

## Judge guide: five minutes

1. Open the [live game](https://quarry.185.7.81.139.sslip.io) and press **Play now**. No wallet is needed.
2. Pick a den (or press **pick one at random**) and press **Start a chase**. Only you can see which den you picked.
3. Make a few moves, and try **Dash** once. Watch the coach: your move is checked in secret, the hounds
   move, one bit comes back with a proof. The dash looks like any other move to everyone else.
4. Finish the chase (or get caught). The route draws itself with the contract's check linked, and the
   hound check replays the house hounds round by round. Then claim your Royal Seals: only you can see
   how many you won.
5. On the landing page, open **How it's fair** and press **Try to find the Quarry**: the relayer refuses a stranger's key.
6. In a second browser, open **Challenge a friend** and play the hounds against yourself. Both sides
   can stake seals in secret during round 1, and the winner is paid after the route check.
7. Read [`Quarry.sol`](contracts/contracts/Quarry.sol), [`ChaseWager.sol`](contracts/contracts/ChaseWager.sol) and the [tests](contracts/test).

## Run it locally

Needs Node 22 and pnpm 10.

```bash
pnpm install
pnpm check
```

A local chain with the FHE mock, the house service and the site, each in its own terminal:

```bash
cd contracts && npx hardhat node
```

```bash
cd contracts && npx hardhat deploy --network localhost
```

```bash
cd apps/service && CHAIN=localhost pnpm dev
```

```bash
cd apps/web && VITE_CHAIN=localhost VITE_API=http://127.0.0.1:8787 pnpm dev
```

## Deploy

See [`deploy/README.md`](deploy/README.md). The service needs a house key (`HOUSE_PRIVATE_KEY`),
which signs the hounds' turns and funds guest players. The contract's owner makes it the house.
Settings are listed in [`apps/service/.env.example`](apps/service/.env.example).

## Limits

- Testnet only.
- Each round waits for a Sepolia block and Zama's relayer, so a round takes seconds, not milliseconds.
- The house hounds run on our server; if it is down, they time out and the chase ends.
- One map for now.
- A pack's round waits for its slowest player, up to 90 seconds, and the house pays one hound move per player each round.
- Pack membership and names are kept by the service (in `DATA_DIR`, `data/` by default), not on chain.
- Public Sepolia RPCs forget event logs after about a day and a half. The service keeps a copy of
  every Quarry event in `DATA_DIR`, reading blocks the main RPC has already dropped from a fallback
  (`ARCHIVE_RPC_URL`, several comma separated), so replays and the leaderboard keep every chase.
  Blocks no fallback can serve are retried every ten minutes. The archive is a cache of
  public events: anyone can rebuild it from an archive node, and live play never depends on it.

## License

[MIT](LICENSE)
