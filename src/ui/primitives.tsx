/** Shared building blocks for the four screens. */

import type { ReactNode } from 'react'

/*//////////////////////////////////////////////////////////////
                              LAYOUT
//////////////////////////////////////////////////////////////*/

export function Screen({
  children,
  dark = false,
  inset = false,
}: {
  children: ReactNode
  dark?: boolean
  /** Reserve room for the fixed tab bar so it never covers the last control. */
  inset?: boolean
}) {
  return (
    <div
      className={`flex min-h-dvh w-full flex-col ${dark ? 'bg-ink text-paper' : 'bg-cream text-ink'}`}
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      <div
        className={`mx-auto flex w-full max-w-[26rem] flex-1 flex-col px-6 pt-6 ${inset ? 'pb-28' : 'pb-8'}`}
      >
        {children}
      </div>
    </div>
  )
}

/** Pushes whatever follows it to the bottom of the screen. */
export function Spacer() {
  return <div className="flex-1" />
}

/*//////////////////////////////////////////////////////////////
                            TYPOGRAPHY
//////////////////////////////////////////////////////////////*/

/**
 * Mixed-weight headline. Pass alternating emphasis:
 * `<Headline parts={[['YOU CAN', false], ['CLAIM', true]]} />`
 */
export function Headline({ parts }: { parts: [string, boolean][] }) {
  return (
    <h1 className="headline">
      {parts.map(([text, strong], i) => (
        <span key={i} className={strong ? 'headline-strong' : 'headline-soft'}>
          {text}
          {i < parts.length - 1 ? ' ' : ''}
        </span>
      ))}
    </h1>
  )
}

/** The big number that stands in for the reference site's photography. */
export function HeroStat({
  label,
  value,
  unit,
  sub,
}: {
  label: string
  value: string
  unit?: string
  sub?: ReactNode
}) {
  return (
    <div className="rise">
      <p className="headline headline-soft">{label}</p>
      <div className="mt-2 flex items-baseline gap-2">
        <span className="hero-figure">{value}</span>
        {unit && <span className="text-xl font-light tracking-tight text-ash">{unit}</span>}
      </div>
      {sub && <div className="mt-3 text-sm font-light text-ash">{sub}</div>}
    </div>
  )
}

/*//////////////////////////////////////////////////////////////
                             CONTROLS
//////////////////////////////////////////////////////////////*/

type PillVariant = 'primary' | 'outline' | 'invert'

export function Pill({
  children,
  onClick,
  variant = 'primary',
  disabled,
  busy,
  full = true,
  type = 'button',
}: {
  children: ReactNode
  onClick?: () => void
  variant?: PillVariant
  disabled?: boolean
  busy?: boolean
  full?: boolean
  type?: 'button' | 'submit'
}) {
  const cls = { primary: 'pill pill-primary', outline: 'pill pill-outline', invert: 'pill pill-invert' }[variant]
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || busy}
      className={`${cls} ${full ? 'w-full' : ''}`}
    >
      <span>{busy ? 'Working…' : children}</span>
      <span aria-hidden="true" className="text-base leading-none opacity-70">
        {busy ? '' : '›'}
      </span>
    </button>
  )
}

/** Small floating status badge with a circular icon token, per the reference. */
export function Chip({ icon, children }: { icon: string; children: ReactNode }) {
  return (
    <span className="chip">
      <span className="chip-token" aria-hidden="true">
        {icon}
      </span>
      {children}
    </span>
  )
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string
  hint?: ReactNode
  children: ReactNode
}) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      <div className="mt-2">{children}</div>
      {hint && <p className="mt-2 text-xs font-light text-ash">{hint}</p>}
    </label>
  )
}

export function Row({ left, right }: { left: ReactNode; right: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5">
      <span className="label">{left}</span>
      <span className="text-right text-sm font-medium break-all">{right}</span>
    </div>
  )
}

/*//////////////////////////////////////////////////////////////
                              STATES
//////////////////////////////////////////////////////////////*/

export function Notice({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'error' }) {
  if (!children) return null
  return (
    <p
      role={tone === 'error' ? 'alert' : undefined}
      className={`rounded-2xl px-4 py-3 text-sm font-light ${
        tone === 'error'
          ? 'bg-ink text-paper'
          : 'border border-line bg-paper/60 text-ash'
      }`}
    >
      {children}
    </p>
  )
}

export function Loading({ what }: { what: string }) {
  return (
    <div className="flex flex-1 items-center justify-center">
      <p className="label">{what}</p>
    </div>
  )
}

/** A thin unlock-progress rule. Grayscale, no fill colour. */
export function Progress({ fraction }: { fraction: number }) {
  const pct = Math.max(0, Math.min(1, fraction)) * 100
  return (
    <div
      className="h-px w-full bg-line"
      role="progressbar"
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div className="h-px bg-ink transition-[width] duration-700" style={{ width: `${pct}%` }} />
    </div>
  )
}
