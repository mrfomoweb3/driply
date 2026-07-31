/**
 * Capture each screen at phone size, for the README and the demo.
 *
 *   PRIVATE_KEY=0x… RECIPIENT_PK=0x… node scripts/screenshots.mjs
 */

import { chromium } from 'playwright'
import { createPublicClient, createWalletClient, http } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'

const RPC = 'https://ethereum-sepolia-rpc.publicnode.com'
const PORT = 4173
const OUT = 'docs/screens'

const publicClient = createPublicClient({ chain: sepolia, transport: http(RPC) })

function provider(account) {
  const wallet = createWalletClient({ account, chain: sepolia, transport: http(RPC) })
  return async ({ method, params = [] }) => {
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [account.address]
    if (method === 'eth_chainId') return '0xaa36a7'
    if (method === 'eth_sendTransaction') {
      const [tx] = params
      return wallet.sendTransaction({
        to: tx.to,
        data: tx.data,
        value: tx.value ? BigInt(tx.value) : undefined,
      })
    }
    return publicClient.request({ method, params })
  }
}

async function shot(browser, account, name, prepare) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
  })
  if (account) {
    const handler = provider(account)
    await page.exposeFunction('__walletRequest', async (payload) => {
      const r = await handler(payload)
      return JSON.parse(JSON.stringify(r, (_, v) => (typeof v === 'bigint' ? `0x${v.toString(16)}` : v)))
    })
    await page.addInitScript(() => {
      window.ethereum = {
        request: (a) => window.__walletRequest({ method: a.method, params: a.params ?? [] }),
        on: () => {},
        removeListener: () => {},
      }
    })
  }
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' })
  if (prepare) await prepare(page)
  await page.waitForTimeout(700)
  await page.screenshot({ path: `${OUT}/${name}.png` })
  console.log('captured', name)
  await page.close()
}

const preview = spawn('npx', ['vite', 'preview', '--port', String(PORT)], {
  stdio: 'ignore',
  detached: true,
})

try {
  mkdirSync(OUT, { recursive: true })
  await new Promise((r) => setTimeout(r, 3000))
  const browser = await chromium.launch()

  const sender = privateKeyToAccount(process.env.PRIVATE_KEY)
  const recipient = privateKeyToAccount(process.env.RECIPIENT_PK)

  await shot(browser, null, '1-connect')
  await shot(browser, recipient, '2-claim', (p) => p.waitForSelector('text=YOU CAN CLAIM'))
  await shot(browser, sender, '3-status', (p) => p.waitForSelector('text=YOU’VE SENT'))
  await shot(browser, sender, '4-create', async (p) => {
    await p.waitForSelector('text=YOU’VE SENT')
    await p.getByRole('button', { name: /Create another Drip/ }).click()
    await p.waitForSelector('text=CREATE')
    await p.getByPlaceholder('0x…').fill(recipient.address)
    const amounts = p.getByPlaceholder('0.00')
    await amounts.nth(0).fill('200')
    await amounts.nth(1).fill('50')
  })

  await browser.close()
} finally {
  try {
    process.kill(-preview.pid)
  } catch {
    /* already gone */
  }
}
