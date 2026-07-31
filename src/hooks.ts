import { useEffect, useState } from 'react'

/** Wall-clock seconds, re-rendering once a second so drip figures tick live. */
export function useNow(active = true): bigint {
  const [now, setNow] = useState(() => BigInt(Math.floor(Date.now() / 1000)))
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => setNow(BigInt(Math.floor(Date.now() / 1000))), 1000)
    return () => clearInterval(t)
  }, [active])
  return now
}

/** Re-run `fn` on an interval, and once immediately. Used to re-read the chain. */
export function usePoll(fn: () => void, ms: number, deps: unknown[] = []) {
  useEffect(() => {
    fn()
    const t = setInterval(fn, ms)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
}
