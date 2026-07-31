# Cycle I submission

**Name:** Driply
**Repo:** https://github.com/mrfomoweb3/driply (MIT)
**Live app:** https://mrfomoweb3.github.io/driply/
**Open in Nimiq Pay:** `nimiqpay://miniapp?url=mrfomoweb3.github.io/driply/`

---

## Description (247 words)

Driply turns family support money into an allowance instead of a lump sum.

Anyone who sends money home knows the failure: you send six months of school fees, it's gone in a
month, and you find out too late. The workarounds are grim — pay a local relative to hold the money
and take a cut, or send smaller amounts yourself every month, tracked by hand and enforced by
phone calls.

Driply replaces both with a contract. The sender locks an amount and sets a pace in ordinary words
— *50 USDT per week*. The funds unlock second by second, and the recipient withdraws whatever has
unlocked, whenever they want. Nothing is lost if they don't check in; it accumulates. The sender
can top up, pause, or cancel — and cancelling only returns what hasn't unlocked yet, so the
recipient never loses money already promised to them.

It uses both Nimiq Pay rails, and it's honest about the difference. USDT and other ERC-20s are
genuinely escrowed by `DripVault`, so neither side can cheat. NIM cannot be — the Mini App SDK
exposes no contract calls on Nimiq's chain — so a NIM drip is instead signed by the sender's Nimiq
key, giving the recipient cryptographic proof of the promise, with each tranche released as a real
NIM transaction. The app says which is which on screen rather than hiding it.

No backend, no indexer, no keys in the app. Every action is approved in Nimiq Pay.

---

## Checklist

- [x] Public GitHub repo, MIT License
- [x] No private keys or secrets committed (deploy + tests read them from the environment)
- [x] Works end-to-end for a first-time user with no instructions
- [x] USDT/NIM as a core mechanic, not a logo
- [x] Built on the Nimiq Pay Mini Apps Framework (`@nimiq/mini-app-sdk` + injected `window.ethereum`)
- [x] Contract deployed and verified working on-chain (Sepolia)
- [x] 22 contract tests + 13-check live E2E passing
- [ ] Nimiq wallet address for payout — **fill in before submitting**
- [ ] Demo clip recorded
- [ ] Submitted at `miniappscompetition.com/submissions/cycle1`
- [ ] Progress posted in the Skool community

## Demo script (60 seconds)

1. Open Driply in Nimiq Pay. Connect — one tap, no seed phrase, no connector modal.
2. **Create Drip**: paste the recipient, lock 200 dUSDT, release 50 per week. The preview says
   "unlocks fully in 4 weeks". Confirm in Nimiq Pay.
3. Switch to the recipient. **Claim** screen shows the figure ticking upward live, second by
   second, with the "Unlocking" chip.
4. Tap **Claim** — dark receipt screen, link to the transaction on Etherscan.
5. Back on the sender's **Status**: "they've claimed" updates, and Pause / End drip are right
   there.
6. Close on the point: *cancel returns only what hasn't unlocked — you can change your mind
   without taking back what you already gave.*
