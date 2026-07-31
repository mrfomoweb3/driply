import { useState } from 'react'
import type { Address } from 'viem'
import { chainConfig, findToken } from '../config'
import { claimDrip, readableError, waitFor, type LoadedDrip } from '../lib/evm'
import {
  claimableAt,
  formatUnits,
  humanDuration,
  lockedAt,
  secondsUntilFullyUnlocked,
  shortAddress,
  statusOf,
  vestedAt,
} from '../lib/drip'
import { useNow } from '../hooks'
import { Chip, Headline, Notice, Pill, Progress, Row, Screen, Spacer } from '../ui/primitives'

/**
 * The recipient's screen, and the single most important one in the app. It
 * answers exactly one question — "how much can I take right now?" — with one
 * action. Everything else is secondary and sits below the fold.
 */
export function Claim({
  chainId,
  account,
  drips,
  onDone,
  onRefresh,
}: {
  chainId: number
  account: Address
  drips: LoadedDrip[]
  onDone: (message: string, hash: string) => void
  onRefresh: () => void
}) {
  const now = useNow()
  const [index, setIndex] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const cfg = chainConfig(chainId)
  const current = drips[Math.min(index, drips.length - 1)]

  if (!current) {
    return (
      <Screen inset>
        <Headline
          parts={[
            ['NOTHING', true],
            ['IS COMING', false],
            ['YET', true],
          ]}
        />
        <p className="mt-4 text-sm font-light text-ash">
          When someone sets up a drip for {shortAddress(account)}, it shows up here automatically.
        </p>
        <Spacer />
        <Pill variant="outline" onClick={onRefresh}>
          Check again
        </Pill>
      </Screen>
    )
  }

  const { id, drip } = current
  const token = findToken(chainId, drip.token)
  const claimable = claimableAt(drip, now)
  const locked = lockedAt(drip, now)
  const status = statusOf(drip, now)
  const eta = secondsUntilFullyUnlocked(drip, now)
  const progress = drip.deposited > 0n ? Number(vestedAt(drip, now)) / Number(drip.deposited) : 0

  const chip = {
    unlocking: { icon: '◔', text: 'Unlocking' },
    paused: { icon: '❙❙', text: 'Paused by sender' },
    cancelled: { icon: '×', text: 'Ended — claim what is left' },
    complete: { icon: '●', text: 'Fully unlocked' },
  }[status]

  async function onClaim() {
    setBusy(true)
    setError(null)
    try {
      const hash = await claimDrip(chainId, account, id)
      await waitFor(chainId, hash)
      onDone(`Claimed ${formatUnits(claimable, token.decimals, 2)} ${token.symbol}`, hash)
    } catch (e) {
      setError(readableError(e))
    } finally {
      setBusy(false)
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
              {formatUnits(d.drip.deposited, findToken(chainId, d.drip.token).decimals, 0)}{' '}
              {findToken(chainId, d.drip.token).symbol}
            </button>
          ))}
        </div>
      )}

      <div className="mt-4">
        {/* Hero stat: the big number does the work photography does on the reference. */}
        <p className="headline headline-soft">YOU CAN CLAIM</p>
        <div className="mt-2 flex items-baseline gap-2">
          <span className="hero-figure">{formatUnits(claimable, token.decimals, 4)}</span>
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
        <Row left="From" right={shortAddress(drip.sender)} />
        <div className="h-px bg-line" />
        <Row
          left="Still locked"
          right={`${formatUnits(locked, token.decimals, 2)} ${token.symbol}`}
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

      <p className="mt-4 text-xs leading-relaxed font-light text-ash">
        There's no rush — anything you don't claim keeps adding up and stays yours.
      </p>

      <Spacer />

      {error && (
        <div className="mb-4">
          <Notice tone="error">{error}</Notice>
        </div>
      )}

      <Pill onClick={onClaim} busy={busy} disabled={claimable === 0n}>
        {claimable === 0n
          ? 'Nothing unlocked yet'
          : `Claim ${formatUnits(claimable, token.decimals, 2)} ${token.symbol}`}
      </Pill>

      <a
        className="mt-4 text-center text-xs font-light text-ash underline underline-offset-2"
        href={`${cfg.explorer}/address/${cfg.vault}`}
        target="_blank"
        rel="noreferrer"
      >
        View the contract holding your money
      </a>
    </Screen>
  )
}
