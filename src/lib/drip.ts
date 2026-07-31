/**
 * Drip maths and formatting.
 *
 * `vestedAt` is a faithful TypeScript mirror of `DripVault._vestedAt`. The UI
 * uses it to tick the claimable figure every second between chain reads, so
 * the number on screen moves the way the money actually does. Anything the
 * user is about to *act* on is still read from, and settled by, the contract.
 */

export interface Drip {
  sender: `0x${string}`
  recipient: `0x${string}`
  token: `0x${string}`
  deposited: bigint
  claimed: bigint
  ratePerSecond: bigint
  vestedSnapshot: bigint
  lastAccrual: bigint
  createdAt: bigint
  paused: boolean
  cancelled: boolean
}

export type DripStatus = 'unlocking' | 'paused' | 'cancelled' | 'complete'

/** Mirrors DripVault._vestedAt: accrue from the snapshot, cap at the deposit. */
export function vestedAt(d: Drip, nowSec: bigint): bigint {
  let vested = d.vestedSnapshot
  if (!d.paused && !d.cancelled && nowSec > d.lastAccrual) {
    vested += d.ratePerSecond * (nowSec - d.lastAccrual)
  }
  return vested > d.deposited ? d.deposited : vested
}

export function claimableAt(d: Drip, nowSec: bigint): bigint {
  const v = vestedAt(d, nowSec)
  return v > d.claimed ? v - d.claimed : 0n
}

export function lockedAt(d: Drip, nowSec: bigint): bigint {
  return d.deposited - vestedAt(d, nowSec)
}

export function statusOf(d: Drip, nowSec: bigint): DripStatus {
  if (d.cancelled) return 'cancelled'
  if (d.paused) return 'paused'
  if (vestedAt(d, nowSec) >= d.deposited) return 'complete'
  return 'unlocking'
}

/** Seconds until the whole balance has unlocked, or null if the clock is stopped. */
export function secondsUntilFullyUnlocked(d: Drip, nowSec: bigint): number | null {
  if (d.paused || d.cancelled || d.ratePerSecond === 0n) return null
  const remaining = lockedAt(d, nowSec)
  if (remaining <= 0n) return 0
  return Number((remaining + d.ratePerSecond - 1n) / d.ratePerSecond)
}

export function nowSec(): bigint {
  return BigInt(Math.floor(Date.now() / 1000))
}

/*//////////////////////////////////////////////////////////////
                            FORMATTING
//////////////////////////////////////////////////////////////*/

/**
 * Fixed-point to string. `maxFrac` trims trailing noise so a live-ticking
 * number stays readable instead of jittering across 18 decimals.
 */
export function formatUnits(value: bigint, decimals: number, maxFrac = 4): string {
  const neg = value < 0n
  const v = neg ? -value : value
  const base = 10n ** BigInt(decimals)
  const whole = v / base
  const frac = v % base

  let fracStr = ''
  if (frac > 0n && maxFrac > 0) {
    fracStr = frac.toString().padStart(decimals, '0').slice(0, maxFrac).replace(/0+$/, '')
  }

  const wholeStr = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${neg ? '-' : ''}${wholeStr}${fracStr ? '.' + fracStr : ''}`
}

/** Parse a human-typed decimal amount into smallest units, without floats. */
export function parseUnits(input: string, decimals: number): bigint {
  const cleaned = input.trim().replace(/,/g, '')
  if (!cleaned || !/^\d*\.?\d*$/.test(cleaned)) throw new Error('Enter a number')
  const [whole = '0', frac = ''] = cleaned.split('.')
  if (frac.length > decimals) throw new Error(`Max ${decimals} decimal places`)
  return BigInt(whole || '0') * 10n ** BigInt(decimals) + BigInt((frac || '0').padEnd(decimals, '0') || '0')
}

/** "3 days", "5 hours" — coarse on purpose; this is reassurance, not a countdown. */
export function humanDuration(seconds: number): string {
  if (seconds <= 0) return 'now'
  const units: [number, string][] = [
    [2_592_000, 'month'],
    [604_800, 'week'],
    [86_400, 'day'],
    [3_600, 'hour'],
    [60, 'minute'],
    [1, 'second'],
  ]
  for (const [size, name] of units) {
    if (seconds >= size) {
      const n = Math.round(seconds / size)
      return `${n} ${name}${n === 1 ? '' : 's'}`
    }
  }
  return 'now'
}

export function shortAddress(a: string): string {
  return a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a
}

/** Format a Nimiq address into its readable 4-char groups. */
export function formatNimAddress(a: string): string {
  const raw = a.replace(/\s/g, '').toUpperCase()
  return raw.match(/.{1,4}/g)?.join(' ') ?? a
}
