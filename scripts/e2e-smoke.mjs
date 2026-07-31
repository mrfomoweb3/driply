/**
 * End-to-end smoke test against the live deployment.
 *
 * Drives the real built app in a headless browser with a mock EIP-1193
 * provider standing in for Nimiq Pay's injected wallet. Reads and writes go to
 * the real Sepolia contract — nothing here is stubbed except the wallet UI
 * that Nimiq Pay would otherwise draw.
 *
 *   PRIVATE_KEY=0x… RECIPIENT_PK=0x… node scripts/e2e-smoke.mjs
 *
 * Keys come from the environment and are never written to the repo.
 */

import { chromium } from 'playwright'
import { createPublicClient, createWalletClient, http, encodeFunctionData } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { spawn } from 'node:child_process'

const RPC = 'https://ethereum-sepolia-rpc.publicnode.com'
const VAULT = '0xf4817d663A88701e81eC20D82c074872C91086dD'
const TOKEN = '0xdCEaddC6De5612e008e39e9D0A249f8af9425bC4'
const PORT = 4173
// Point at the deployed app to verify the real thing: BASE_URL=https://… node scripts/e2e-smoke.mjs
const BASE_URL = process.env.BASE_URL ?? `http://localhost:${PORT}`

const senderPk = process.env.PRIVATE_KEY
const recipientPk = process.env.RECIPIENT_PK
if (!senderPk || !recipientPk) {
  console.error('Set PRIVATE_KEY and RECIPIENT_PK in the environment.')
  process.exit(1)
}

const publicClient = createPublicClient({ chain: sepolia, transport: http(RPC) })

const vaultAbi = [
  {
    type: 'function',
    name: 'createDrip',
    stateMutability: 'payable',
    inputs: [
      { name: 'recipient', type: 'address' },
      { name: 'token', type: 'address' },
      { name: 'ratePerSecond', type: 'uint256' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [{ type: 'uint256' }],
  },
]

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}

/** A minimal EIP-1193 provider that signs with `account` and forwards reads. */
function makeProvider(account) {
  const wallet = createWalletClient({ account, chain: sepolia, transport: http(RPC) })
  return async ({ method, params = [] }) => {
    switch (method) {
      case 'eth_requestAccounts':
      case 'eth_accounts':
        return [account.address]
      case 'eth_chainId':
        return '0xaa36a7'
      case 'eth_sendTransaction': {
        const [tx] = params
        return wallet.sendTransaction({
          to: tx.to,
          data: tx.data,
          value: tx.value ? BigInt(tx.value) : undefined,
        })
      }
      default:
        return publicClient.request({ method, params })
    }
  }
}

async function withPage(account, fn) {
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const handler = makeProvider(account)

  await page.exposeFunction('__walletRequest', async (payload) => {
    const result = await handler(payload)
    // Serialise BigInt so it survives the bridge back into the page.
    return JSON.parse(JSON.stringify(result, (_, v) => (typeof v === 'bigint' ? `0x${v.toString(16)}` : v)))
  })

  await page.addInitScript(() => {
    window.ethereum = {
      isMock: true,
      request: (args) => window.__walletRequest({ method: args.method, params: args.params ?? [] }),
      on: () => {},
      removeListener: () => {},
    }
  })

  page.on('pageerror', (e) => check('no page errors', false, e.message))

  await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' })
  try {
    await fn(page)
  } finally {
    await browser.close()
  }
}

async function main() {
  const sender = privateKeyToAccount(senderPk)
  const recipient = privateKeyToAccount(recipientPk)

  // A fresh drip so there is always something unlocking during the run:
  // 5 dUSDT at 0.1/second, fully unlocked in 50 seconds.
  console.log('Creating a fresh drip on Sepolia…')
  const senderWallet = createWalletClient({ account: sender, chain: sepolia, transport: http(RPC) })
  const hash = await senderWallet.sendTransaction({
    to: VAULT,
    data: encodeFunctionData({
      abi: vaultAbi,
      functionName: 'createDrip',
      args: [recipient.address, TOKEN, 100_000n, 5_000_000n],
    }),
  })
  await publicClient.waitForTransactionReceipt({ hash })
  console.log('  drip created:', hash)

  // Let a few seconds of value unlock before the recipient looks at it.
  await new Promise((r) => setTimeout(r, 8_000))

  // Only serve locally when we're not testing an already-deployed URL.
  const preview = process.env.BASE_URL
    ? null
    : spawn('npx', ['vite', 'preview', '--port', String(PORT)], { stdio: 'ignore', detached: true })
  if (preview) await new Promise((r) => setTimeout(r, 3_000))

  try {
    /* ---------------- recipient: sees and claims ---------------- */
    await withPage(recipient, async (page) => {
      await page.waitForSelector('text=YOU CAN CLAIM', { timeout: 20_000 })
      check('recipient lands on the Claim screen', true)

      const figure = await page.locator('.hero-figure').first().innerText()
      check('claimable figure is rendered', /\d/.test(figure), `showing "${figure}"`)

      // The figure must tick without a reload — that's the live accrual.
      const before = await page.locator('.hero-figure').first().innerText()
      await page.waitForTimeout(3_000)
      const after = await page.locator('.hero-figure').first().innerText()
      check('claimable ticks live', before !== after, `${before} -> ${after}`)

      const chip = await page.locator('.chip').first().innerText()
      check('status chip shows Unlocking', /Unlocking/.test(chip), chip)

      const balBefore = await publicClient.readContract({
        address: TOKEN,
        abi: [
          {
            type: 'function',
            name: 'balanceOf',
            stateMutability: 'view',
            inputs: [{ type: 'address' }],
            outputs: [{ type: 'uint256' }],
          },
        ],
        functionName: 'balanceOf',
        args: [recipient.address],
      })

      await page.getByRole('button', { name: /^Claim / }).click()
      await page.waitForSelector('text=Done', { timeout: 90_000 })
      check('claim confirms on the dark receipt screen', true)

      const balAfter = await publicClient.readContract({
        address: TOKEN,
        abi: [
          {
            type: 'function',
            name: 'balanceOf',
            stateMutability: 'view',
            inputs: [{ type: 'address' }],
            outputs: [{ type: 'uint256' }],
          },
        ],
        functionName: 'balanceOf',
        args: [recipient.address],
      })
      check('recipient balance actually increased', balAfter > balBefore, `${balBefore} -> ${balAfter}`)
    })

    /* ---------------- sender: sees the drip and its controls ---------------- */
    await withPage(sender, async (page) => {
      await page.waitForSelector('text=YOU’VE SENT', { timeout: 20_000 })
      check('sender lands on the Status screen', true)

      const body = await page.locator('body').innerText()
      check('status shows what the recipient claimed', /claimed/i.test(body))
      check('sender controls are present', /Pause unlocking/.test(body) && /End drip/.test(body))

      await page.getByRole('button', { name: /Create another Drip/ }).click()
      await page.waitForSelector('text=CREATE', { timeout: 10_000 })
      check('sender can reach the Create screen', true)

      // Form validation: a bad address must not enable submission.
      await page.getByPlaceholder('0x…').fill('not-an-address')
      await page.waitForTimeout(300)
      const invalid = await page.locator('body').innerText()
      check('invalid recipient is rejected', /not a valid Ethereum address/.test(invalid))

      await page.getByPlaceholder('0x…').fill(recipient.address)
      const amounts = page.getByPlaceholder('0.00')
      await amounts.nth(0).fill('10')
      await amounts.nth(1).fill('7')
      await page.waitForTimeout(500)
      const planned = await page.locator('body').innerText()
      // innerText reflects rendered text, and .label is CSS-uppercased.
      check('schedule preview appears', /unlocks fully in/i.test(planned))
    })

    /* ---------------- no wallet: degrades honestly ---------------- */
    const browser = await chromium.launch()
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' })
    await page.waitForSelector('text=SEND AN ALLOWANCE', { timeout: 10_000 })
    const noWallet = await page.locator('body').innerText()
    check('no-wallet state explains itself', /No wallet detected/.test(noWallet))
    await browser.close()
  } finally {
    try {
      if (preview) process.kill(-preview.pid)
    } catch {
      /* already gone */
    }
  }

  const failed = results.filter((r) => !r.ok)
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
  process.exit(failed.length ? 1 : 0)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
