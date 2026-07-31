/**
 * Local record of NIM drips.
 *
 * NIM drips have no contract to read from, so the sender's device holds the
 * schedule. What makes it more than a note-to-self is the signature: the terms
 * are signed by the sender's Nimiq key, and every released tranche is a real
 * on-chain transaction whose hash is kept here. The recipient can verify both
 * without trusting this file.
 */

import type { SignedAgreement, NimTerms } from './nimiq'

const KEY = 'driply.nim.drips.v1'

export interface NimTranche {
  hash: string
  luna: string
  at: number
}

export interface NimDrip {
  id: string
  terms: NimTerms
  agreement: SignedAgreement
  /** Total released so far, in luna. */
  paidLuna: string
  tranches: NimTranche[]
  paused: boolean
  cancelled: boolean
}

function readAll(): NimDrip[] {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as NimDrip[]) : []
  } catch {
    return []
  }
}

function writeAll(drips: NimDrip[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(drips))
  } catch {
    // Private-mode storage failures shouldn't take the app down; the drip just
    // won't survive a reload, and the signed agreement is still exportable.
  }
}

export function listNimDrips(sender?: string): NimDrip[] {
  const all = readAll()
  if (!sender) return all
  const me = sender.replace(/\s/g, '')
  return all.filter((d) => d.terms.sender.replace(/\s/g, '') === me)
}

export function getNimDrip(id: string): NimDrip | undefined {
  return readAll().find((d) => d.id === id)
}

export function saveNimDrip(drip: NimDrip): void {
  const all = readAll()
  const i = all.findIndex((d) => d.id === drip.id)
  if (i >= 0) all[i] = drip
  else all.push(drip)
  writeAll(all)
}

export function recordTranche(id: string, tranche: NimTranche): NimDrip | undefined {
  const drip = getNimDrip(id)
  if (!drip) return undefined
  drip.tranches.push(tranche)
  drip.paidLuna = (BigInt(drip.paidLuna) + BigInt(tranche.luna)).toString()
  saveNimDrip(drip)
  return drip
}

export function removeNimDrip(id: string): void {
  writeAll(readAll().filter((d) => d.id !== id))
}

/*//////////////////////////////////////////////////////////////
                              SCHEDULE
//////////////////////////////////////////////////////////////*/

/** Unlocked so far, in luna, capped at the promised total. Mirrors the EVM maths. */
export function nimVested(drip: NimDrip, nowSec: number): bigint {
  if (drip.cancelled) return BigInt(drip.paidLuna)
  const total = BigInt(drip.terms.totalLuna)
  if (drip.paused) return BigInt(drip.paidLuna)
  const elapsed = BigInt(Math.max(0, nowSec - drip.terms.startTime))
  const vested = BigInt(drip.terms.ratePerSecond) * elapsed
  return vested > total ? total : vested
}

/** Unlocked but not yet released — what the sender owes right now. */
export function nimDue(drip: NimDrip, nowSec: number): bigint {
  const due = nimVested(drip, nowSec) - BigInt(drip.paidLuna)
  return due > 0n ? due : 0n
}

export function nimRemaining(drip: NimDrip): bigint {
  const left = BigInt(drip.terms.totalLuna) - BigInt(drip.paidLuna)
  return left > 0n ? left : 0n
}

/** A portable receipt the recipient can independently verify. */
export function exportAgreement(drip: NimDrip): string {
  return JSON.stringify(
    {
      driply: 'nim-drip-agreement-v1',
      terms: drip.terms,
      termsHash: drip.agreement.termsHash,
      signature: drip.agreement.signature,
      publicKey: drip.agreement.publicKey,
      released: drip.tranches,
    },
    null,
    2,
  )
}
