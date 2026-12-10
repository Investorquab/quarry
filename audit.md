# Quarry: internal security and reliability audit

**Internally audited** by the team, with an AI coding assistant, on 10 December 2026. No independent
auditor has reviewed Quarry.

|                   |                                                                                                                                                |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Commit audited    | `1c1475b` (main, 10 Dec 2026)                                                                                                                  |
| Fixes             | `fd2c8ac` to `fe5a44c`, plus the dependency upgrade, on main                                                                                   |
| In scope          | `contracts/` (Quarry, RoyalSeals), `apps/service/` (API, house hounds, drip, packs, event archive), `apps/web/`, `packages/client/`, `deploy/` |
| Attacked live     | a local Hardhat FHEVM node with both contracts, the service and the web app, all from this repo                                                |
| Not attacked live | the Sepolia contracts, the public demo server and Zama's relayer (read-only checks only)                                                       |

## Summary

We tried to break Quarry as an attacker would: a player who wants free prizes, a stranger with curl,
a hound player who wants to see the fox, a broken network, and a compromised game server. We found
**10 issues**. All 10 are fixed, each fix was attacked again, and all of them are live.

| ID   | Severity | Area         | Finding                                                                                           | Status                                 |
| ---- | -------- | ------------ | ------------------------------------------------------------------------------------------------- | -------------------------------------- |
| F-1  | Medium   | RoyalSeals   | Anyone could mint unlimited seals by running their own hounds                                     | Fixed `fd2c8ac`; redeployed on Sepolia |
| F-2  | Medium   | Service API  | Anonymous move announcements made the service poll the RPC 8 times each, without limit            | Fixed `a3b0e8c`; live                  |
| F-3  | Low      | Service API  | Every `/api/health` request read the house balance from the RPC                                   | Fixed `6490cda`; live                  |
| F-4  | Medium   | Web          | A reload with the network down showed "Loading your chase…" forever, with no explanation          | Fixed `0cf024a`                        |
| F-5  | Low      | Web          | A dropped connection was reported as "the Zama relayer did not answer"                            | Fixed `0cf024a`                        |
| F-6  | Low      | Web          | Missing chases, packs and players were dead ends; `/hunt/<missing>` said "you aren't the hounds"  | Fixed `0cf024a`                        |
| F-7  | Low      | Web          | On phones under 720 px tall, the coach cut its text in half                                       | Fixed `0cf024a`                        |
| F-8  | Low      | Web          | After claiming seals, nothing said where to see them; the claim showed on chases that pay nothing | Fixed `0cf024a`                        |
| F-9  | Low      | Deploy       | Any site could frame the game, whose guest key signs without a prompt                             | Fixed `5259295`; live                  |
| F-10 | Medium   | Web          | Replays of old chases trusted our server's event archive without checking it                      | Fixed `fe5a44c`                        |
| D-1  | Low      | Dependencies | `react-router` 6 (4 advisories, 1 high) and `ws` (1 high)                                         | Upgraded; `pnpm audit --prod` is clean |

**Severity** is rated for a testnet game whose prize token has no monetary value:

- **Medium:** breaks a promise the product makes, or lets one person degrade the game for everyone.
- **Low:** a hardening fix, or a broken flow with a workaround.

Nothing let anyone see a hidden square, forge a result, move for another player or take funds.

## What we tried to protect

| Asset or promise                                                                   | Where it is made                  |
| ---------------------------------------------------------------------------------- | --------------------------------- |
| Your square is hidden from the hounds, our server and everyone else                | README, landing page, play screen |
| Nobody can cheat: every secret step is checked, and the route is proven at the end | README, replay page               |
| "You don't have to trust our server"                                               | README, trust model               |
| Royal Seals: a hidden prize, paid by the contract, once per chase                  | README, end screen                |
| The house wallet, which pays the hounds' gas and the faucet                        | service                           |
| The guest key in the browser, which signs moves without a prompt                   | web app                           |
| The game stays playable when the network, relayer or server misbehaves             | play screen                       |

**Who might attack:**

- a player trying to win prizes or ranks they didn't earn;
- a hound player, or the server, trying to learn the fox's square;
- an anonymous client of the API;
- a compromised game server;
- another website, by framing the game;
- a bad network, as a non-malicious "attacker".

## Method

1. **Leak sweep.** We scanned the working tree, all 52 commits of history and the built web bundle for
   keys, tokens and private hosts, and checked for shipped source maps. Result: no hits. The bundle
   holds only public URLs.
2. **Contract attacks.** Each attack is written as a test in
   [`contracts/test/security/Attacks.ts`](contracts/test/security/Attacks.ts). It runs with every
   other test and now asserts that the attack fails.
3. **API attacks.** We ran curl floods and malformed requests against a local service, counting the
   RPC calls each attack caused from the node's log. The regression tests are in
   [`apps/service/test/security/api.test.ts`](apps/service/test/security/api.test.ts).
4. **Web chaos.** Playwright drove a real chase on an emulated iPhone 13 while we:
   - cut the chain RPC for 20 seconds mid-move;
   - reloaded mid-chase;
   - reloaded with the RPC down;
   - took the game server down for 30 seconds;
   - opened links to chases, packs and challenges that don't exist;
   - served the replay a tampered archive.
     We also swept every page at 360, 390, 768 and 1440 px, checking for script errors, sideways
     overflow and missing ways back.
5. **Fix, re-attack.** Each fix was attacked again the same way, with the result recorded below, and
   the full `pnpm check` was run afterwards.

## Findings

### F-1 (Medium): free Royal Seals by running your own hounds

**What was wrong.** [`RoyalSeals.claim`](contracts/contracts/RoyalSeals.sol) paid any chase that
ended in an escape with a checked route. A player can start a chase with their own address, or a
friend's, as the hounds. They then never move the hounds onto the fox, so the chase always ends in an
escape, worth 20 to 51 seals. There was no limit on how often this works.

**How we exploited it.** The test "a player who runs their own hounds cannot claim seals" played a
full chase with the player as the hounds, published the route and called `claim`. Before the fix the
claim succeeded. The same happened with a friend as the hounds.

**Fix.** `claim` now pays only chases whose hounds are the house, and never a chase the house key
played against itself. The web app hides the claim on other chases.

**Re-attack.** Self-run hounds, friend hounds and the house key as the player each get `NoPrize`.
House chases still pay, and a stranger who claims still pays the player, not themselves.

**Deployed.** The fixed contract is live on Sepolia at `0xF706…8e48` (10 Dec 2026). The first deployment, `0xE11a…9800`, still has the bug and is no longer used.
Seals held there would not carry over: they are a testnet prize with no value.

### F-2 (Medium): flooding the RPC through move announcements

**What was wrong.** `POST /api/turn` lets a player's browser tell the house that a move is on its way,
so the hounds can answer in the same block. It needed no sign-in and had no rate limit. Every new
transaction hash made the house poll the RPC up to 8 times, and remembered the hash forever. The house
shares its RPC quota with every chase.

**How we exploited it.** 50 POSTs with random hashes caused 400 `eth_getTransactionByHash` calls; 200
POSTs caused 1,600. On a free public RPC, that gets the server's quota cut and stalls the hounds in
every chase.

**Fix:**

- Every route that writes, or makes the service call the chain, now has a per-client limit:
  - move announcements: 60 a minute;
  - faucet: 10 a minute;
  - packs: 30 a minute;
  - names: 10 a minute.
- At most 8 announced moves are looked up at once. Past that, the normal loop takes the turn a few
  seconds later.
- The list of hashes already seen is capped.
- Oversized and malformed bodies get 413 or 400, and a 500 no longer echoes internal error text.

**Re-attack.** 200 POSTs now get 60 accepted and 140 refused with 429, and cause 64 lookups instead
of 1,600. Spoofing `X-Forwarded-For` with a fake first entry changes nothing, because only the entry
our proxy adds counts. The hounds kept playing throughout.

### F-3 (Low): `/api/health` called the RPC on every request

100 requests made 100 `eth_getBalance` calls. The balance is now cached for 15 seconds, so 100
requests make 1 call.

### F-4 (Medium): stuck on "Loading your chase…"

**What was wrong.** With the chain unreachable, a reload showed "Loading your chase… Reading it from
the chain and decrypting your square" with no end, no error and only a faint text link.

**How we found it.** The chaos run reloaded the page with the RPC blocked and took a screenshot after
25 seconds.

**Fix.** The loading screen, and the loading states of replays, packs, challenges and profiles, now
have a back link. After 12 seconds they explain that the network or relayer may be slow, that it keeps
trying and the chase is safe, with **Try again** and a large **Start a new chase** button.

**Re-attack.** The same run shows that message. When the RPC comes back, the chase resumes by itself
within a second.

### F-5 (Low): the wrong culprit

Any failed fetch was reported as "The Zama relayer did not answer". With the RPC cut, players were
told the relayer was down. Network failures now read "Can't reach the network right now… nothing was
lost". Royal Seals' own errors (`NoPrize`, `AlreadyClaimed`…) are now explained in plain words too.
Covered by tests in [`errors.test.ts`](apps/web/src/lib/errors.test.ts).

### F-6 (Low): dead ends

**What was wrong:**

- `/chase/999` showed "There is no chase #999 yet." and nothing else.
- `/pack/<unknown>` and the "can't load this player" page had no back link.
- `/hunt/999` claimed "You aren't the hounds in this chase".

**Fix.** Each of these now has a back link and a next step (**Start a new chase**, **See all
chases**, **Try again**), and `/hunt/<missing>` says the chase doesn't exist. The page sweep confirms
the fix on every size.

### F-7 (Low): coach text cut in half on phones

On screens under 720 px tall, which covers most phones in Safari, the coach box was 42 px. Its heading
plus one line needs about 51 px, so the line showed only its top half. It is now 54 px and ends the
line with an ellipsis.

### F-8 (Low): seals you couldn't find

After **Claim your seals**, nothing said the balance lives on the profile, behind the account menu.
Now:

- the claim result links to "See all your seals on your profile", which scrolls to the balance;
- the account menu reads "My profile, seals and challenges";
- the claim no longer appears on chases the contract won't pay.

Checked end to end on a phone: claim, link, **Show my seals**, "6 Royal Seals".

### F-9 (Low): framing

The guest key signs moves without a prompt, and the site could be framed by any page, which could
steer a player's clicks. [`deploy/Caddyfile`](deploy/Caddyfile) now sends `X-Frame-Options: DENY` and
`frame-ancestors 'none'`. It applies once the server's Caddy configuration is updated.

### F-10 (Medium): replays trusted our server's archive

**What was wrong.** Public RPCs forget logs after about a day and a half, so replays of older chases
are rebuilt from the service's event archive (`/api/history`). The browser used those events as they
came. A compromised server could have shown an old chase with a different ending, or a passed route
check it never had. That breaks the promise that you don't have to trust our server.

**How we exploited it.** Playwright served the replay page an archive with the chase's last two events
removed. The replay rendered the incomplete history.

**Fix.** When archived events are used, the replay compares them with the contract's live state:
player, hounds, phase, outcome, final round, whether the route was checked and found legal, and the
round of every step. If anything disagrees, it shows nothing. Covered by
[`archive-trust.test.ts`](packages/client/test/archive-trust.test.ts).

**Re-attack.** The tampered archive gets "Our server's copy of this chase disagrees with the contract
(missing end, missing route), so it isn't shown"; the honest one plays normally.

**What remains.** For a chase older than the RPC's window, the replay checks the ending and the shape
of the route against the contract, but the exact squares still come from the archive. To verify them
too, the browser would have to decrypt the route's public handles again through the relayer.

## After the audit: Quarry v3

Our strict review after the audit scored fairness low: the contract drew the den, dashes were public,
and nobody could check the house hounds. Quarry v3 (Sepolia `0xf4cb0B6094d817B02F6EB5dA1E203e2bA7aA65C2`,
with Royal Seals at `0xBe29FEDEea9017fc8C50FD69390B9a04C65F1a32`) changes the rules, and we attacked the
new parts the same way:

- **You pick your den**, as an encrypted index into eight. Tests: only the player can read it, it can't be
  publicly decrypted during the chase, an index past the last is den 0, and the FHE cost is the same
  whichever den is picked.
- **Dashes are hidden.** Every turn is two encrypted steps; the second counts only as a dash, against an
  encrypted count of dashes left. Tests: a dash and a move emit the same events and the same number of
  step handles at the same HCU; nobody but the player can read the count; sending a second step every
  round still gives only two dashes; `publishRoute` counts the dashes in the route too.
- **Sniff answers become public at the end**, so the replay page re-runs the house plan in the browser
  (`checkHouseHounds`). Tests: secret during the chase, public after; a chase played to plan matches
  every round; a hound that leaves the plan is named at its round.

Played end to end on the local chain in an emulated iPhone 13: den picked, a dash spent (the button went
from 2 left to 1), the chase finished, and the replay confirmed the house hounds in all 6 rounds.

## After the audit: secret wagers

[`ChaseWager.sol`](contracts/contracts/ChaseWager.sol) (Sepolia `0x2bB05D19127507C2887DB0CfB9F711c3310Acf11`) holds Royal Seals staked by two friends on a
challenge chase and pays the winner once the route is checked. We attacked it before deploying it
(13 tests in [`ChaseWager.ts`](contracts/test/ChaseWager.ts)):

- **Who may stake.** A house chase, a chase against yourself, a stranger, a second stake from the same
  player and a stake after round 1 are all refused. So is a stake with no operator approval, and one
  made from an encrypted input someone else created.
- **Who may read a stake.** Only its owner. The other player, a stranger and the contract owner can't
  decrypt it, and nothing is made publicly decryptable.
- **Payout.** Refused before the chase ends, before the route is checked, and a second time. The winner
  gets `min(stakes)` from the loser, the extra comes back, and a lone stake is refunded in full.
- **Bluffs.** A stake larger than the balance moves 0 seals. The contract then risks 0, so it can't pay
  out seals it never received.

Played end to end on the local chain with two browsers: the Quarry staked 3 and the hounds' player 2,
the Quarry escaped, and the balances moved by exactly 2 each way.

All of these are in the test suites and run on every push:

- **Moves:**
  - a move encrypted by another account, or for another contract, is refused;
  - a stranger replaying the player's own encrypted move gets `NotQuarry`.
- **Secrets:**
  - the hounds can't decrypt the fox's square, any of its steps or its den;
  - nobody can publicly decrypt the steps before the chase ends;
  - the fox and strangers can't read a sniff answer.
- **Proofs:**
  - last round's KMS proof can't settle this round;
  - one chase's route proof can't publish another's route;
  - forged results, forged cover squares and wrong-length cleartexts are refused.
- **Finished chases:** nothing moves a finished chase, and a timeout can't be claimed on it.
- **Royal Seals:**
  - a stranger who claims pays the player;
  - nobody else can read the amount;
  - each chase pays once;
  - a timeout pays nothing;
  - an overdrawn transfer sends nothing.
- **API:**
  - a pack join must be signed by the chase's own player;
  - only the host can start a pack;
  - a move announcement must match its signed transaction, be pending, target this contract, come
    from the chase's player and be a house chase;
  - oversized ids, hashes and bodies are refused.

## Not tested

- **Live attacks.** Nothing was attacked on Sepolia or the public server; the live checks were
  read-only.
- **Zama's stack.** The relayer, the KMS and the coprocessors are out of scope and trusted.
- **Load.** No load test on shared infrastructure, only the bounded floods above against our own local
  service.
- **Real devices and wallets.** Phones were emulated in Chromium, not tested on a real iPhone or
  Android. MetaMask and other injected wallets were not driven automatically; the guest key was.
- **Accessibility.** No full WCAG audit.

## Accepted risks

- **What the game reveals by design:**
  - whether you were caught, each round;
  - your square on cover rounds 3 and 6;
  - your whole route once the chase ends.
    The hounds' sniffs, the caught bits and the public moves let a good hound narrow down where you are;
    that is the game.
- **The hounds.** The house hounds are a bot on our server. It can only read what a human hound player
  could, and the contract checks every hound move. Since v3, anyone can also replay a solo house chase's
  hounds after it ends and check they followed the published plan; pack chases plan for every player at
  once, so they can't be checked one chase at a time.
- **Faucet abuse.** Someone with many IP addresses can claim faucet gas more often. The daily cap
  bounds the loss.
- **Names.** They allow letters from any script, so look-alike names (a Cyrillic "А" for a Latin
  "A") are possible.
- **Wasted gas.** A player can make the house waste a cheap reverted hound turn each round, by
  replacing a pending move. It costs the player a transaction each time.
- **Timeouts.** If the server is down for 15 minutes, a chase can end by timeout. Anyone can still
  settle a round with the public proof.
- **Wagers between friends.** Two players can agree to throw a chase; they only move seals between
  themselves. Whether each side staked is public; the amounts are not. A wager pays out once the route
  is published: our service does it for every chase, and anyone else can with the public proof.

## Open items

These need the owner:

1. **Redeploy the service and web app** from main, so the wager panel appears on the live site.
2. **Top up the house wallet**, which pays the hounds' moves and guest gas.

## Re-run the audit's tests

```bash
pnpm check                                                        # everything, as CI runs it
pnpm --filter @quarry/contracts exec hardhat test test/security/Attacks.ts
pnpm --filter @quarry/service exec vitest run test/security
```

## Earlier review

The review before this audit fixed three issues:

- the faucet keeps a reserve, so it can never drain the hounds' key;
- the faucet's per-network limit reads the client IP from our own proxy;
- the leaderboard ranks hiders on house chases only.
