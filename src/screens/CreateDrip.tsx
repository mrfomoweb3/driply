import { useEffect, useMemo, useState } from 'react'
import type { Address } from 'viem'
import { chainConfig, NATIVE, PERIODS } from '../config'
import {
  allowance,
  approveToken,
  createDrip,
  faucetToken,
  readableError,
  tokenBalance,
  waitFor,
} from '../lib/evm'
import { formatUnits, humanDuration, parseUnits } from '../lib/drip'
import {
  isNimAddress,
  NIM_DECIMALS,
  signAgreement,
  type NimTerms,
} from '../lib/nimiq'
import { saveNimDrip } from '../lib/nimStore'
import { Field, Headline, Notice, Pill, Row, Screen } from '../ui/primitives'

const NIM_RAIL = 'NIM'

export function CreateDrip({
  chainId,
  account,
  nimAddress,
  onDone,
}: {
  chainId: number
  account: Address | null
  nimAddress: string | null
  onDone: (message: string, hash?: string, view?: 'status' | 'nim') => void
}) {
  const cfg = chainConfig(chainId)

  const rails = useMemo(() => {
    const list: { key: string; symbol: string; decimals: number; address?: Address }[] =
      cfg.tokens.map((t) => ({
        key: t.address,
        symbol: t.symbol,
        decimals: t.decimals,
        address: t.address,
      }))
    if (nimAddress) list.push({ key: NIM_RAIL, symbol: 'NIM', decimals: NIM_DECIMALS })
    return list
  }, [cfg, nimAddress])

  const [railKey, setRailKey] = useState(rails[0]?.key ?? '')
  const rail = rails.find((r) => r.key === railKey) ?? rails[0]
  const isNim = rail?.key === NIM_RAIL

  const [recipient, setRecipient] = useState('')
  const [total, setTotal] = useState('')
  const [release, setRelease] = useState('')
  const [periodIdx, setPeriodIdx] = useState(1) // default: per week
  const period = PERIODS[periodIdx]

  const [balance, setBalance] = useState<bigint | null>(null)
  const [allowed, setAllowed] = useState<bigint>(0n)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const tokenCfg = cfg.tokens.find((t) => t.address === rail?.address)

  /* Balance + allowance for the selected EVM token. */
  useEffect(() => {
    if (isNim || !account || !rail?.address) {
      setBalance(null)
      return
    }
    let live = true
    Promise.all([
      tokenBalance(chainId, rail.address, account),
      allowance(chainId, rail.address, account),
    ])
      .then(([b, a]) => {
        if (!live) return
        setBalance(b)
        setAllowed(a)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [chainId, account, rail?.address, isNim, busy])

  /* Derived plan: parse inputs into contract units and describe the schedule. */
  const plan = useMemo(() => {
    if (!rail) return { error: null as string | null }
    try {
      if (!total.trim() || !release.trim()) return { error: null }
      const totalUnits = parseUnits(total, rail.decimals)
      const releaseUnits = parseUnits(release, rail.decimals)
      if (totalUnits === 0n) return { error: 'Enter an amount to lock.' }
      if (releaseUnits === 0n) return { error: 'Enter how much to release each period.' }

      const ratePerSecond = releaseUnits / BigInt(period.seconds)
      if (ratePerSecond === 0n) {
        return { error: `That releases too slowly to track. Try a larger amount per ${period.label}.` }
      }
      const seconds = Number(totalUnits / ratePerSecond)
      return { totalUnits, releaseUnits, ratePerSecond, seconds, error: null }
    } catch (e) {
      return { error: (e as Error).message }
    }
  }, [total, release, period, rail])

  const recipientValid = isNim
    ? isNimAddress(recipient)
    : /^0x[a-fA-F0-9]{40}$/.test(recipient.trim())

  const ready =
    !!rail && recipientValid && !!plan.ratePerSecond && !plan.error && (isNim ? !!nimAddress : !!account)

  const needsApproval =
    !isNim &&
    rail?.address !== NATIVE &&
    !!plan.totalUnits &&
    allowed < (plan.totalUnits ?? 0n)

  const insufficient =
    !isNim && balance !== null && !!plan.totalUnits && balance < plan.totalUnits

  /*//////////////////////////////////////////////////////////////
                              ACTIONS
  //////////////////////////////////////////////////////////////*/

  async function run(what: string, fn: () => Promise<void>) {
    setBusy(what)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(readableError(e))
    } finally {
      setBusy(null)
    }
  }

  const onFaucet = () =>
    run('faucet', async () => {
      if (!account || !rail?.address) return
      const hash = await faucetToken(chainId, account, rail.address)
      await waitFor(chainId, hash)
    })

  const onApprove = () =>
    run('approve', async () => {
      if (!account || !rail?.address) return
      const hash = await approveToken(chainId, account, rail.address)
      await waitFor(chainId, hash)
      setAllowed(2n ** 256n - 1n)
    })

  const onCreate = () =>
    run('create', async () => {
      if (!rail || !plan.totalUnits || !plan.ratePerSecond) return

      if (isNim) {
        if (!nimAddress) throw new Error('Connect Nimiq Pay first')
        const terms: NimTerms = {
          sender: nimAddress,
          recipient: recipient.replace(/\s/g, '').toUpperCase(),
          totalLuna: plan.totalUnits.toString(),
          ratePerSecond: plan.ratePerSecond.toString(),
          startTime: Math.floor(Date.now() / 1000),
        }
        // The host wallet shows its own signing dialog here.
        const agreement = await signAgreement(terms)
        saveNimDrip({
          id: crypto.randomUUID(),
          terms,
          agreement,
          paidLuna: '0',
          tranches: [],
          paused: false,
          cancelled: false,
        })
        onDone('Drip agreement signed', undefined, 'nim')
        return
      }

      if (!account || !rail.address) throw new Error('Connect your wallet first')
      const hash = await createDrip(chainId, account, {
        recipient: recipient.trim() as Address,
        token: rail.address,
        ratePerSecond: plan.ratePerSecond,
        amount: plan.totalUnits,
      })
      await waitFor(chainId, hash)
      onDone('Drip created', hash, 'status')
    })

  /*//////////////////////////////////////////////////////////////
                                VIEW
  //////////////////////////////////////////////////////////////*/

  return (
    <Screen inset>
      <Headline
        parts={[
          ['CREATE', true],
          ['A', false],
          ['DRIP', true],
        ]}
      />
      <p className="mt-3 text-sm font-light text-ash">
        Lock an amount, set the pace. They can only take what has unlocked.
      </p>

      <div className="mt-8 space-y-5">
        <Field label="Send as">
          <div className="flex flex-wrap gap-2">
            {rails.map((r) => (
              <button
                key={r.key}
                onClick={() => setRailKey(r.key)}
                className={
                  r.key === railKey
                    ? 'pill pill-primary !px-5 !py-2.5 !text-xs'
                    : 'pill pill-outline !px-5 !py-2.5 !text-xs'
                }
              >
                {r.symbol}
              </button>
            ))}
          </div>
        </Field>

        {isNim ? (
          <Notice>
            NIM drips are <strong className="font-medium">sender-enforced</strong>. Nimiq's chain
            has no contracts in the Mini App SDK, so Driply can't hold your NIM in escrow. It
            signs the schedule with your key — proof for them — and you release each unlocked
            tranche with one tap. For escrowed, hands-off drips choose {cfg.tokens[0].symbol}.
          </Notice>
        ) : (
          tokenCfg?.note && <Notice>{tokenCfg.note}</Notice>
        )}

        <Field
          label="Recipient"
          hint={
            recipient && !recipientValid
              ? isNim
                ? 'That is not a valid Nimiq address (NQ…).'
                : 'That is not a valid Ethereum address (0x…).'
              : undefined
          }
        >
          <input
            className="field text-sm"
            inputMode="text"
            autoCapitalize={isNim ? 'characters' : 'none'}
            autoCorrect="off"
            spellCheck={false}
            placeholder={isNim ? 'NQ…' : '0x…'}
            value={recipient}
            onChange={(e) => setRecipient(e.target.value)}
          />
        </Field>

        <Field
          label="Total to lock"
          hint={
            balance !== null && rail ? (
              <span>
                Balance {formatUnits(balance, rail.decimals, 2)} {rail.symbol}
                {tokenCfg?.faucet && account && (
                  <>
                    {' · '}
                    <button
                      onClick={onFaucet}
                      disabled={!!busy}
                      className="underline underline-offset-2"
                    >
                      {busy === 'faucet' ? 'getting…' : 'get test tokens'}
                    </button>
                  </>
                )}
              </span>
            ) : undefined
          }
        >
          <div className="flex items-center gap-3">
            <input
              className="field min-w-0 flex-1"
              inputMode="decimal"
              placeholder="0.00"
              value={total}
              onChange={(e) => setTotal(e.target.value)}
            />
            <span className="text-sm font-light text-ash">{rail?.symbol}</span>
          </div>
        </Field>

        <Field label="Release">
          <div className="flex items-center gap-2">
            <input
              className="field min-w-0 flex-1"
              inputMode="decimal"
              placeholder="0.00"
              value={release}
              onChange={(e) => setRelease(e.target.value)}
            />
            <span className="shrink-0 text-sm font-light text-ash">per</span>
            <select
              className="field w-auto shrink-0 !py-3.5 pr-8"
              value={periodIdx}
              onChange={(e) => setPeriodIdx(Number(e.target.value))}
            >
              {PERIODS.map((p, i) => (
                <option key={p.label} value={i}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
        </Field>

        {plan.seconds !== undefined && !plan.error && (
          <div className="card rise">
            <Row
              left="Unlocks fully in"
              right={humanDuration(plan.seconds)}
            />
            <div className="h-px bg-line" />
            <Row
              left="They can take"
              right={`${release} ${rail?.symbol} per ${period.label}`}
            />
            <div className="h-px bg-line" />
            <Row left="Never more than" right={`${total} ${rail?.symbol} total`} />
          </div>
        )}

        {plan.error && <Notice tone="error">{plan.error}</Notice>}
        {insufficient && (
          <Notice tone="error">
            Not enough {rail?.symbol}. Lower the amount
            {tokenCfg?.faucet ? ' or get test tokens above.' : '.'}
          </Notice>
        )}
        {error && <Notice tone="error">{error}</Notice>}
      </div>

      <div className="mt-8 space-y-3">
        {needsApproval && !insufficient && (
          <Pill variant="outline" onClick={onApprove} busy={busy === 'approve'} disabled={!ready}>
            Allow Driply to lock {rail?.symbol}
          </Pill>
        )}
        <Pill
          onClick={onCreate}
          busy={busy === 'create'}
          disabled={!ready || !!busy || insufficient || (needsApproval && !isNim)}
        >
          {isNim ? 'Sign drip agreement' : 'Create Drip'}
        </Pill>
      </div>
    </Screen>
  )
}
