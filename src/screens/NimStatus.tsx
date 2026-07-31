import { useState } from 'react'
import { formatUnits, humanDuration, formatNimAddress } from '../lib/drip'
import { NIM_DECIMALS, sendTranche } from '../lib/nimiq'
import {
  exportAgreement,
  listNimDrips,
  nimDue,
  nimRemaining,
  nimVested,
  recordTranche,
  removeNimDrip,
  saveNimDrip,
  type NimDrip,
} from '../lib/nimStore'
import { useNow } from '../hooks'
import { Chip, Headline, Notice, Pill, Progress, Row, Screen, Spacer } from '../ui/primitives'

/**
 * The NIM rail's sender view. Everything here is real: the signature is made
 * by the host wallet's key, and each release is an on-chain NIM transaction
 * carrying the drip reference in its data field. What it is *not* is escrowed
 * — that's stated on screen rather than buried, because the difference is the
 * whole point of the product.
 */
export function NimStatus({
  nimAddress,
  onCreate,
  onDone,
}: {
  nimAddress: string
  onCreate: () => void
  onDone: (message: string) => void
}) {
  const now = useNow()
  const [version, setVersion] = useState(0)
  const [index, setIndex] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showAgreement, setShowAgreement] = useState(false)

  const drips = listNimDrips(nimAddress)
  const drip: NimDrip | undefined = drips[Math.min(index, drips.length - 1)]
  void version // re-render key after local mutations

  if (!drip) {
    return (
      <Screen inset>
        <Headline
          parts={[
            ['NO NIM', false],
            ['DRIPS', true],
            ['YET', false],
          ]}
        />
        <p className="mt-4 text-sm font-light text-ash">
          Set up a NIM schedule and sign it, so the person you support knows exactly what's coming.
        </p>
        <Spacer />
        <Pill onClick={onCreate}>Create a Drip</Pill>
      </Screen>
    )
  }

  const nowSec = Number(now)
  const total = BigInt(drip.terms.totalLuna)
  const paid = BigInt(drip.paidLuna)
  const due = nimDue(drip, nowSec)
  const remaining = nimRemaining(drip)
  const rate = BigInt(drip.terms.ratePerSecond)
  const progress = total > 0n ? Number(nimVested(drip, nowSec)) / Number(total) : 0
  const etaSeconds = rate > 0n && !drip.paused && !drip.cancelled ? Number(remaining / rate) : null

  const chip = drip.cancelled
    ? { icon: '×', text: 'Ended' }
    : drip.paused
      ? { icon: '❙❙', text: 'Paused' }
      : due > 0n
        ? { icon: '↑', text: 'Tranche ready to send' }
        : { icon: '◔', text: 'Unlocking' }

  async function onRelease() {
    if (!drip) return
    setBusy('send')
    setError(null)
    try {
      const hash = await sendTranche({
        recipient: drip.terms.recipient,
        luna: due,
        reference: drip.id.slice(0, 8),
      })
      recordTranche(drip.id, { hash, luna: due.toString(), at: Date.now() })
      setVersion((v) => v + 1)
      onDone(`Sent ${formatUnits(due, NIM_DECIMALS, 2)} NIM`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  function toggle(field: 'paused' | 'cancelled') {
    if (!drip) return
    saveNimDrip({ ...drip, [field]: !drip[field] })
    setVersion((v) => v + 1)
  }

  async function copyAgreement() {
    if (!drip) return
    try {
      await navigator.clipboard.writeText(exportAgreement(drip))
      onDone('Agreement copied — send it to them')
    } catch {
      setShowAgreement(true)
    }
  }

  return (
    <Screen inset>
      {drips.length > 1 && (
        <div className="mb-6 flex flex-wrap gap-2">
          {drips.map((d, i) => (
            <button
              key={d.id}
              onClick={() => setIndex(i)}
              className={
                i === index
                  ? 'pill pill-primary !px-4 !py-2 !text-xs'
                  : 'pill pill-outline !px-4 !py-2 !text-xs'
              }
            >
              {d.terms.recipient.slice(0, 8)}…
            </button>
          ))}
        </div>
      )}

      <div className="mt-4">
        <p className="headline headline-soft">READY TO SEND</p>
        <div className="mt-2 flex items-baseline gap-2">
          <span className="hero-figure">{formatUnits(due, NIM_DECIMALS, 4)}</span>
          <span className="text-xl font-light tracking-tight text-ash">NIM</span>
        </div>
        <div className="mt-5">
          <Chip icon={chip.icon}>{chip.text}</Chip>
        </div>
      </div>

      <div className="mt-8">
        <Progress fraction={progress} />
      </div>

      <div className="mt-6 card">
        <Row left="To" right={<span className="font-mono text-xs">{formatNimAddress(drip.terms.recipient)}</span>} />
        <div className="h-px bg-line" />
        <Row left="Promised" right={`${formatUnits(total, NIM_DECIMALS, 2)} NIM`} />
        <div className="h-px bg-line" />
        <Row left="Already sent" right={`${formatUnits(paid, NIM_DECIMALS, 2)} NIM`} />
        <div className="h-px bg-line" />
        <Row
          left="Unlock rate"
          right={`${formatUnits(rate * 86_400n, NIM_DECIMALS, 2)} NIM / day`}
        />
        {etaSeconds !== null && etaSeconds > 0 && (
          <>
            <div className="h-px bg-line" />
            <Row left="Fully sent in" right={humanDuration(etaSeconds)} />
          </>
        )}
        <div className="h-px bg-line" />
        <Row
          left="Signed terms"
          right={<span className="font-mono text-xs">{drip.agreement.termsHash.slice(0, 16)}…</span>}
        />
      </div>

      {drip.tranches.length > 0 && (
        <div className="mt-4">
          <p className="label">Released so far</p>
          <div className="mt-2 space-y-1">
            {drip.tranches
              .slice()
              .reverse()
              .map((t) => (
                <div key={t.hash} className="flex justify-between text-xs font-light text-ash">
                  <span>{new Date(t.at).toLocaleDateString()}</span>
                  <span>{formatUnits(BigInt(t.luna), NIM_DECIMALS, 2)} NIM</span>
                </div>
              ))}
          </div>
        </div>
      )}

      <div className="mt-4">
        <Notice>
          Driply isn't holding this NIM — you are. The schedule is signed with your key so they can
          verify what you promised, and each release is a real NIM transaction you approve.
        </Notice>
      </div>

      {showAgreement && (
        <textarea
          readOnly
          className="field mt-3 h-40 font-mono text-[0.6rem]"
          value={exportAgreement(drip)}
        />
      )}

      {error && (
        <div className="mt-4">
          <Notice tone="error">{error}</Notice>
        </div>
      )}

      <Spacer />

      <div className="mt-8 space-y-3">
        <Pill onClick={onRelease} busy={busy === 'send'} disabled={due === 0n || drip.cancelled}>
          {due === 0n ? 'Nothing unlocked yet' : `Send ${formatUnits(due, NIM_DECIMALS, 2)} NIM now`}
        </Pill>
        <Pill variant="outline" onClick={copyAgreement}>
          Share the signed agreement
        </Pill>
        {!drip.cancelled && (
          <Pill variant="outline" onClick={() => toggle('paused')}>
            {drip.paused ? 'Resume unlocking' : 'Pause unlocking'}
          </Pill>
        )}
        <Pill variant="outline" onClick={onCreate}>
          Create another Drip
        </Pill>
      </div>

      <button
        onClick={() => {
          removeNimDrip(drip.id)
          setIndex(0)
          setVersion((v) => v + 1)
        }}
        className="mt-4 text-center text-xs font-light text-ash underline underline-offset-2"
      >
        Remove this drip from this device
      </button>
    </Screen>
  )
}
