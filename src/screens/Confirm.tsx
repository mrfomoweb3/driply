import { useEffect } from 'react'
import { chainConfig } from '../config'
import { Pill, Screen, Spacer } from '../ui/primitives'

/**
 * The dark punctuation screen. Brief by design: it confirms, offers the
 * receipt, and gets out of the way after a beat.
 */
export function Confirm({
  chainId,
  message,
  hash,
  onDone,
}: {
  chainId: number
  message: string
  hash?: string
  onDone: () => void
}) {
  const cfg = chainConfig(chainId)

  useEffect(() => {
    const t = setTimeout(onDone, 3_600)
    return () => clearTimeout(t)
  }, [onDone])

  return (
    <Screen dark>
      <Spacer />
      <div className="rise">
        <p className="text-xs font-light tracking-[0.18em] text-paper/50 uppercase">Done</p>
        <p className="mt-3 text-3xl leading-[1.05] font-bold tracking-[-0.02em]">{message}</p>
        {hash && (
          <a
            className="mt-6 inline-block text-xs font-light text-paper/60 underline underline-offset-4"
            href={`${cfg.explorer}/tx/${hash}`}
            target="_blank"
            rel="noreferrer"
          >
            See it on {cfg.name}
          </a>
        )}
      </div>
      <Spacer />
      <Pill variant="invert" onClick={onDone}>
        Continue
      </Pill>
    </Screen>
  )
}
