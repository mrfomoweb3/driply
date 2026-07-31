/**
 * Nimiq access through the Nimiq Pay host wallet.
 *
 * A note on what is and isn't enforced here, because it matters:
 *
 * The Mini App SDK's Nimiq provider exposes accounts, message signing,
 * consensus/height, basic transactions and staking. It has no way to deploy or
 * call a contract, so a NIM drip *cannot* be escrowed the way the EVM drip is.
 * Driply does not pretend otherwise. A NIM drip is a signed commitment plus a
 * schedule: the terms are hashed and signed by the sender's Nimiq key, so the
 * recipient holds cryptographic proof of what was promised, and each unlocked
 * tranche is a real on-chain NIM transaction the sender releases with one tap.
 *
 * Enforced by a contract on the EVM side; enforced by a signature and the
 * sender's own hand on the NIM side. The UI labels which is which.
 */

import { init, getHostLanguage } from '@nimiq/mini-app-sdk'
import type { NimiqProvider } from '@nimiq/mini-app-sdk'

export const LUNA_PER_NIM = 100_000n // 1 NIM = 1e5 luna
export const NIM_DECIMALS = 5

let provider: NimiqProvider | null = null

/** True when running inside Nimiq Pay (or any host injecting the provider). */
export function hasNimiq(): boolean {
  return !!(globalThis as { nimiq?: unknown }).nimiq
}

export function hostLanguage(): string {
  return getHostLanguage() ?? navigator.language.split('-')[0] ?? 'en'
}

/** Resolve the injected provider, waiting briefly for the host to inject it. */
export async function nimiqProvider(timeout = 4_000): Promise<NimiqProvider> {
  if (provider) return provider
  provider = await init({ timeout })
  return provider
}

function unwrap<T>(result: T | { error: { type: string; message: string } }): T {
  if (result && typeof result === 'object' && 'error' in (result as object)) {
    throw new Error((result as { error: { message: string } }).error.message)
  }
  return result as T
}

export interface NimAccount {
  address: string
  blockNumber: number
  consensus: boolean
}

export async function connectNimiq(): Promise<NimAccount> {
  const nimiq = await nimiqProvider()
  const [accounts, consensus, blockNumber] = await Promise.all([
    nimiq.listAccounts(),
    nimiq.isConsensusEstablished(),
    nimiq.getBlockNumber(),
  ])
  const list = unwrap(accounts)
  if (!list.length) throw new Error('Nimiq Pay returned no account')
  return { address: list[0], blockNumber, consensus }
}

/*//////////////////////////////////////////////////////////////
                        THE SIGNED AGREEMENT
//////////////////////////////////////////////////////////////*/

export interface NimTerms {
  sender: string
  recipient: string
  /** Total promised, in luna. */
  totalLuna: string
  /** Unlock rate, in luna per second. */
  ratePerSecond: string
  /** Unix seconds. */
  startTime: number
}

/**
 * Canonical, stable serialisation of the terms. Field order is fixed here so
 * the same agreement always hashes to the same digest on any device.
 */
export function canonicalTerms(t: NimTerms): string {
  return [
    'Driply drip agreement v1',
    `from:${t.sender.replace(/\s/g, '')}`,
    `to:${t.recipient.replace(/\s/g, '')}`,
    `total:${t.totalLuna}`,
    `rate:${t.ratePerSecond}`,
    `start:${t.startTime}`,
  ].join('\n')
}

export async function hashTerms(t: NimTerms): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalTerms(t))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export interface SignedAgreement {
  termsHash: string
  signature: string
  publicKey: string
}

/** Ask the host wallet to sign the drip terms. Nimiq Pay shows its own dialog. */
export async function signAgreement(terms: NimTerms): Promise<SignedAgreement> {
  const nimiq = await nimiqProvider()
  const message = canonicalTerms(terms)
  const result = unwrap(await nimiq.sign(message))
  return {
    termsHash: await hashTerms(terms),
    signature: result.signature,
    publicKey: result.publicKey,
  }
}

/*//////////////////////////////////////////////////////////////
                             TRANCHES
//////////////////////////////////////////////////////////////*/

/**
 * Release one unlocked tranche as a real NIM transaction. The reference is
 * written into the transaction's data field so the payment is traceable back
 * to the drip on-chain, not just in the app.
 */
export async function sendTranche(args: {
  recipient: string
  luna: bigint
  reference: string
}): Promise<string> {
  const nimiq = await nimiqProvider()
  const value = Number(args.luna)
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error('Invalid tranche amount')

  const data = `driply:${args.reference}`
  const result = await nimiq.sendBasicTransactionWithData({
    recipient: args.recipient.replace(/\s/g, ''),
    value,
    data,
  })
  return unwrap(result)
}

/** Basic NIM address shape check: NQ + 2 check digits + 32 base32 chars. */
export function isNimAddress(a: string): boolean {
  return /^NQ[0-9]{2}[0-9A-HJ-NP-VXYZ]{32}$/.test(a.replace(/\s/g, '').toUpperCase())
}
