# Driply

**Send family support money as a controlled allowance, not a lump sum.**

A Nimiq Pay Mini App. The sender locks funds and sets a release rate; the recipient can only
withdraw what has unlocked so far. No proxy relative managing the money, no monthly transfer to
remember, no way to spend six months of school fees in one weekend.

| | |
|---|---|
| **Live app** | https://mrfomoweb3.github.io/driply/ |
| **Open in Nimiq Pay** | `nimiqpay://miniapp?url=mrfomoweb3.github.io/driply/` |
| **Network** | Sepolia (`11155111`) — a chain Nimiq Pay supports |
| **DripVault** | [`0xf4817d663A88701e81eC20D82c074872C91086dD`](https://sepolia.etherscan.io/address/0xf4817d663A88701e81eC20D82c074872C91086dD) |
| **Demo USDT** | [`0xdCEaddC6De5612e008e39e9D0A249f8af9425bC4`](https://sepolia.etherscan.io/address/0xdCEaddC6De5612e008e39e9D0A249f8af9425bC4) |
| **License** | MIT |

---

## The problem

People supporting family from a distance hit the same failure repeatedly: money sent for a
specific purpose gets spent on something else, and nobody finds out until it's gone. The existing
workarounds are a local proxy who takes a cut, or sending smaller amounts on a schedule tracked by
hand and enforced by phone calls.

Driply is neither a savings group nor an invoice tool. It's a **control mechanism for money you
have already decided to give.**

## How it works

1. **Create a drip** — recipient, total amount, and a release rate in the words people actually
   use: *50 dUSDT per week*.
2. **The contract holds it.** Funds unlock continuously, second by second.
3. **They claim whenever.** Unclaimed balance accumulates and is never lost.
4. **The sender stays in control** — top up, pause, resume, or cancel. Cancelling returns only the
   *unvested* remainder; everything already unlocked stays claimable by the recipient.

<p align="center">
  <img src="docs/screens/1-connect.png" width="24%" alt="Connect screen" />
  <img src="docs/screens/4-create.png" width="24%" alt="Create Drip screen" />
  <img src="docs/screens/2-claim.png" width="24%" alt="Claim screen" />
  <img src="docs/screens/3-status.png" width="24%" alt="Drip status screen" />
</p>

## Two rails, and an honest difference between them

Driply supports both of Nimiq Pay's rails, but they do not give you the same guarantee, and the app
says so on screen rather than burying it.

**USDT / ERC-20 / ETH — contract-enforced.** `DripVault` custodies the funds. The sender cannot
take back what has already unlocked, and the recipient cannot take more than has. This is the real
product.

**NIM — sender-enforced.** The Mini App SDK's Nimiq provider exposes accounts, message signing,
consensus/height, basic transactions and staking — there is **no way to deploy or call a contract
on Nimiq's own chain from a Mini App**. So a NIM drip cannot be escrowed. What Driply does instead
is real but weaker: it hashes the drip terms and has the sender's Nimiq key sign them, giving the
recipient cryptographic proof of what was promised, and each unlocked tranche is a genuine on-chain
NIM transaction carrying the drip reference in its data field. The schedule and the signature are
real; the custody is not. The app labels this everywhere it appears.

We chose to ship the weaker NIM path clearly labelled rather than either fake an escrow or drop NIM
support and pretend the limitation doesn't exist.

## Architecture

```
┌──────────────────────┐        ┌───────────────────────┐
│  Driply (WebView)    │◄──────►│  Nimiq Pay (host)     │
│  React + Vite + TS   │        │  keys, approval UI    │
└──────────┬───────────┘        └───────────────────────┘
           │
           ├─ window.ethereum (EIP-1193) ──► DripVault on Sepolia   [escrowed]
           └─ @nimiq/mini-app-sdk init() ──► NIM accounts, sign, tx  [signed]
```

- **No connector library, no WalletConnect project id.** Nimiq Pay injects the provider; the app
  uses it directly via `viem`.
- **No backend, no database, no indexer.** The contract indexes drips per address
  (`dripsSentBy` / `dripsReceivedBy`), so the app finds a user's drips from the chain alone.
- **No keys in the app, ever.** Every state-changing call is approved in Nimiq Pay's native dialog.
- **Reads work before connecting** via a public RPC, so screens render immediately.

### The unlock maths

```
vested    = min(deposited, vestedSnapshot + ratePerSecond × (now − lastAccrual))
claimable = vested − claimed
```

Accrual is *banked into a snapshot* on every top-up, pause and cancel rather than recomputed from
the start time. That's what makes pausing exact, and it stops a top-up from retroactively
unlocking the time a drained drip spent sitting at its cap. There's a regression test for
precisely that (`test_topUpDoesNotRetroactivelyUnlockIdleTime`).

`src/lib/drip.ts` mirrors `_vestedAt` in TypeScript so the claimable figure ticks live between
chain reads. Anything the user acts on is still settled by the contract.

## Contract

[`contracts/src/DripVault.sol`](contracts/src/DripVault.sol) — no owner, no admin key, no
upgradeability, no protocol fee. It custodies funds only for the life of a drip.

- Reentrancy guard and checks-effects-interactions on every path that moves value.
- ERC-20 transfers tolerate tokens that return no data — **including real USDT**. The testnet
  stand-in `DemoUSDT` deliberately reproduces that quirk so the vault is exercised against it.
- Fee-on-transfer safe: deposits credit the amount actually received, not the amount requested.
- `createDrip` rejects a zero address, your own address, a zero rate and a zero amount.

## Tests

```bash
npm run test:contracts   # 22 forge tests, incl. 2 fuzz properties
npm run test:e2e         # drives the real UI against the live Sepolia deployment
```

The E2E is not mocked at the chain: it creates a real drip, opens the built app in a headless
browser behind a stand-in EIP-1193 provider, waits for the figure to tick, clicks **Claim**, and
asserts the recipient's on-chain token balance actually went up. 13 checks.

## Run it locally

```bash
npm install
npm run dev          # http://localhost:5173
```

Open it inside Nimiq Pay for the full experience — outside, there's no injected wallet and the app
says so instead of failing silently.

Deploy your own vault:

```bash
cd contracts
forge test
forge script script/Deploy.s.sol:Deploy \
  --rpc-url <rpc> --private-key <key> --broadcast
```

Then point `src/config.ts` at the new addresses. On a mainnet the script deploys only the vault —
set the token list to the real USDT/USDC address for that chain.

## Design

Grayscale only — near-black `#141414`, cream `#F7F6F2`, warm gray `#8C8C86`. No accent colour, no
decorative chrome. Hierarchy comes from weight and case: headlines mix bold near-black with light
gray inside a single line, and the role that photography plays on a marketing site is played here
by one big number. Buttons are pills with a trailing `›`, and every screen carries exactly one
primary action, labelled with what you can do right now ("Claim 12 dUSDT") rather than what the
mechanism is called.

## What v1 deliberately leaves out

Multi-recipient drips, receipt/proof-of-spend uploads, push notifications when funds unlock, and
any fiat off-ramp. Each is a different product; none of them are pretended at here.

## Security notes

- No private keys or secrets are committed. The deploy script and the E2E read keys from the
  environment.
- `DemoUSDT` is a worthless testnet toy with an open `faucet()`. It exists so the demo is
  self-serve, and it is not deployed on mainnets.
- The vault is unaudited. It holds real value only if you choose to put real value in it.
