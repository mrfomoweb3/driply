import { useState } from 'react'
import type { Address } from 'viem'
import { chainConfig, findToken, NATIVE } from '../config'
import {
  allowance,
  approveToken,
  cancelDrip,
  readableError,
  setDripPaused,
  topUpDrip,
  waitFor,
  type LoadedDrip,
} from '../lib/evm'
import {
  claimableAt,
  formatUnits,
  humanDuration,
  lockedAt,
  parseUnits,
  secondsUntilFullyUnlocked,
  shortAddress,
  statusOf,
  vestedAt,
} from '../lib/drip'
import { useNow } from '../hooks'
import { Chip, Headline, Notice, Pill, Progress, Row, Screen, Spacer } from '../ui/primitives'

/** The sender's screen: what you've committed, what's left, and the controls. */
export function Status({
  chainId,
  account,
  drips,
  onDone,
  onCreate,
  onRefresh,
}: {
  chainId: number
  account: Address
  drips: LoadedDrip[]
  onDone: (message: string, hash: string) => void
  onCreate: () => void
  onRefresh: () => void
}) {
  const now = useNow()
  const [index, setIndex] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [topUp, setTopUp] = useState('')
  const [showTopUp, setShowTopUp] = useState(false)

  const cfg = chainConfig(chainId)
  const current = drips[Math.min(index, drips.length - 1)]

  if (!current) {
    return (
      <Screen inset>
        <Headline
          parts={[
            ['YOU HAVEN’T', false],
            ['SET UP', false],
            ['A DRIP', true],
          ]}
        />
        <p className="mt-4 text-sm font-light text-ash">
          Lock an amount for someone and choose how fast it reaches them.
        </p>
        <Spacer />
        <Pill onClick={onCreate}>Create a Drip</Pill>
      </Screen>
    )
  }

  const { id, drip } = current
  const token = findToken(chainId, drip.token)
  const status = statusOf(drip, now)
  const locked = lockedAt(drip, now)
  const eta = secondsUntilFullyUnlocked(drip, now)
  const unclaimed = claimableAt(drip, now)
  const progress = drip.deposited > 0n ? Number(vestedAt(drip, now)) / Number(drip.deposited) : 0

  const chip = {
    unlocking: { icon: '◔', text: 'Unlocking' },
    paused: { icon: '❙❙', text: 'Paused' },
    cancelled: { icon: '×', text: 'Cancelled' },
    complete: { icon: '●', text: 'Fully delivered' },
  }[status]

  async function run(what: string, fn: () => Promise<`0x${string}`>, message: string) {
    setBusy(what)
    setError(null)
    try {
      const hash = await fn()
      await waitFor(chainId, hash)
      onDone(message, hash)
    } catch (e) {
      setError(readableError(e))
    } finally {
      setBusy(null)
    }
  }

  const onPause = () =>
    run(
      'pause',
      () => setDripPaused(chainId, account, id, !drip.paused),
      drip.paused ? 'Drip resumed' : 'Drip paused',
    )

  const onCancel = () =>
    run('cancel', () => cancelDrip(chainId, account, id), 'Drip ended, unspent funds returned')

  async function onTopUp() {
    setBusy('topup')
    setError(null)
    try {
      const amount = parseUnits(topUp, token.decimals)
      if (amount === 0n) throw new Error('Enter an amount above zero.')
      if (drip.token !== NATIVE) {
        const allowed = await allowance(chainId, drip.token, account)
        if (allowed < amount) {
          const approveHash = await approveToken(chainId, account, drip.token)
          await waitFor(chainId, approveHash)
        }
      }
      const hash = await topUpDrip(chainId, account, id, amount, drip.token)
      await waitFor(chainId, hash)
      setTopUp('')
      setShowTopUp(false)
      onDone(`Added ${topUp} ${token.symbol}`, hash)
    } catch (e) {
      setError(readableError(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Screen inset>
      {drips.length > 1 && (
        <div className="-mx-6 mb-6 flex gap-2 overflow-x-auto px-6 pb-1">
          {drips.map((d, i) => (
            <button
              key={d.id.toString()}
              onClick={() => setIndex(i)}
              className={
                i === index
                  ? 'pill pill-primary shrink-0 !px-4 !py-2 !text-xs'
                  : 'pill pill-outline shrink-0 !px-4 !py-2 !text-xs'
              }
            >
              To {shortAddress(d.drip.recipient)}
            </button>
          ))}
        </div>
      )}

      <div className="mt-4">
        <p className="headline headline-soft">YOU’VE SENT</p>
        <div className="mt-2 flex items-baseline gap-2">
          <span className="hero-figure">{formatUnits(drip.deposited, token.decimals, 2)}</span>
          <span className="text-xl font-light tracking-tight text-ash">{token.symbol}</span>
        </div>
        <div className="mt-5">
          <Chip icon={chip.icon}>{chip.text}</Chip>
        </div>
      </div>

      <div className="mt-8">
        <Progress fraction={progress} />
      </div>

      <div className="mt-6 card">
        <Row left="To" right={shortAddress(drip.recipient)} />
        <div className="h-px bg-line" />
        <Row
          left="Still locked"
          right={`${formatUnits(locked, token.decimals, 2)} ${token.symbol}`}
        />
        <div className="h-px bg-line" />
        <Row
          left="They’ve claimed"
          right={`${formatUnits(drip.claimed, token.decimals, 2)} ${token.symbol}`}
        />
        <div className="h-px bg-line" />
        <Row
          left="Waiting for them"
          right={`${formatUnits(unclaimed, token.decimals, 2)} ${token.symbol}`}
        />
        <div className="h-px bg-line" />
        <Row
          left="Unlock rate"
          right={`${formatUnits(drip.ratePerSecond * 86_400n, token.decimals, 2)} ${token.symbol} / day`}
        />
        {eta !== null && eta > 0 && (
          <>
            <div className="h-px bg-line" />
            <Row left="Fully unlocked in" right={humanDuration(eta)} />
          </>
        )}
      </div>

      {showTopUp && (
        <div className="mt-4 rise">
          <div className="flex items-center gap-3">
            <input
              className="field"
              inputMode="decimal"
              placeholder={`Amount in ${token.symbol}`}
              value={topUp}
              onChange={(e) => setTopUp(e.target.value)}
            />
            <button
              onClick={onTopUp}
              disabled={!!busy || !topUp.trim()}
              className="pill pill-primary !px-5 !py-3 !text-xs shrink-0"
            >
              {busy === 'topup' ? 'Working…' : 'Add ›'}
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="mt-4">
          <Notice tone="error">{error}</Notice>
        </div>
      )}

      <Spacer />

      <div className="mt-8 space-y-3">
        {!drip.cancelled && (
          <>
            <Pill variant="outline" onClick={() => setShowTopUp((v) => !v)} disabled={!!busy}>
              {showTopUp ? 'Never mind' : 'Add more funds'}
            </Pill>
            <Pill variant="outline" onClick={onPause} busy={busy === 'pause'} disabled={!!busy}>
              {drip.paused ? 'Resume unlocking' : 'Pause unlocking'}
            </Pill>
            <Pill variant="outline" onClick={onCancel} busy={busy === 'cancel'} disabled={!!busy}>
              End drip and take back what’s locked
            </Pill>
          </>
        )}
        <Pill onClick={onCreate} disabled={!!busy}>
          Create another Drip
        </Pill>
      </div>

      <button
        onClick={onRefresh}
        className="mt-4 text-center text-xs font-light text-ash underline underline-offset-2"
      >
        Refresh from {cfg.name}
      </button>
    </Screen>
  )
}
