import { useCallback, useEffect, useState } from 'react'
import type { Address } from 'viem'
import { chainConfig, DEFAULT_CHAIN, CHAINS } from './config'
import {
  connect,
  currentAccount,
  currentChainId,
  getInjected,
  hasInjected,
  loadDrips,
  readableError,
  switchChain,
  type LoadedDrip,
} from './lib/evm'
import { connectNimiq, hasNimiq } from './lib/nimiq'
import { listNimDrips } from './lib/nimStore'
import { Claim } from './screens/Claim'
import { Confirm } from './screens/Confirm'
import { Connect } from './screens/Connect'
import { CreateDrip } from './screens/CreateDrip'
import { NimStatus } from './screens/NimStatus'
import { Status } from './screens/Status'
import { Loading, Notice, Pill, Screen } from './ui/primitives'

type View = 'connect' | 'create' | 'status' | 'claim' | 'nim' | 'confirm'

export default function App() {
  const [ready, setReady] = useState(false)
  const [account, setAccount] = useState<Address | null>(null)
  const [chainId, setChainId] = useState<number>(DEFAULT_CHAIN)
  const [nimAddress, setNimAddress] = useState<string | null>(null)

  const [sent, setSent] = useState<LoadedDrip[]>([])
  const [received, setReceived] = useState<LoadedDrip[]>([])

  const [view, setView] = useState<View>('connect')
  const [returnTo, setReturnTo] = useState<View>('status')
  const [confirmation, setConfirmation] = useState<{ message: string; hash?: string } | null>(null)

  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const supported = chainId in CHAINS

  /*//////////////////////////////////////////////////////////////
                              CHAIN DATA
  //////////////////////////////////////////////////////////////*/

  const refresh = useCallback(
    async (addr = account, chain = chainId) => {
      if (!addr || !(chain in CHAINS)) return
      try {
        const loaded = await loadDrips(chain, addr)
        setSent(loaded.sent)
        setReceived(loaded.received)
        return loaded
      } catch (e) {
        setError(readableError(e))
      }
    },
    [account, chainId],
  )

  /** Land the user where their money is: claiming beats sending beats creating. */
  const routeFor = useCallback((s: LoadedDrip[], r: LoadedDrip[], nim: string | null): View => {
    if (r.length) return 'claim'
    if (s.length) return 'status'
    if (nim && listNimDrips(nim).length) return 'nim'
    return 'create'
  }, [])

  /*//////////////////////////////////////////////////////////////
                             CONNECTION
  //////////////////////////////////////////////////////////////*/

  const attach = useCallback(
    async (addr: Address, chain: number) => {
      setAccount(addr)
      setChainId(chain)
      if (!(chain in CHAINS)) return

      const loaded = await loadDrips(chain, addr).catch(() => ({ sent: [], received: [] }))
      setSent(loaded.sent)
      setReceived(loaded.received)

      // The Nimiq account rides along: inside Nimiq Pay both are the same user.
      let nim = nimAddress
      if (!nim && hasNimiq()) {
        nim = await connectNimiq()
          .then((a) => a.address)
          .catch(() => null)
        setNimAddress(nim)
      }
      setView(routeFor(loaded.sent, loaded.received, nim))
    },
    [nimAddress, routeFor],
  )

  /* Silent restore: if the host already authorised us, skip the connect screen. */
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const [addr, chain] = await Promise.all([currentAccount(), currentChainId()])
        if (!live) return
        if (addr) await attach(addr, chain)
        else setChainId(chain)
      } catch {
        /* fall through to the connect screen */
      } finally {
        if (live) setReady(true)
      }
    })()
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* Follow the host wallet if the user switches account or network under us. */
  useEffect(() => {
    const injected = getInjected()
    if (!injected?.on) return

    const onAccounts = (...args: unknown[]) => {
      const accounts = args[0] as string[]
      if (!accounts?.length) {
        setAccount(null)
        setView('connect')
      } else {
        void attach(accounts[0] as Address, chainId)
      }
    }
    const onChain = (...args: unknown[]) => {
      const next = Number.parseInt(args[0] as string, 16)
      setChainId(next)
      if (account) void attach(account, next)
    }

    injected.on('accountsChanged', onAccounts)
    injected.on('chainChanged', onChain)
    return () => {
      injected.removeListener?.('accountsChanged', onAccounts)
      injected.removeListener?.('chainChanged', onChain)
    }
  }, [account, chainId, attach])

  /* Keep the on-chain view fresh while the user is looking at it. */
  useEffect(() => {
    if (!account || !supported) return
    const t = setInterval(() => void refresh(), 15_000)
    return () => clearInterval(t)
  }, [account, supported, refresh])

  async function onConnect() {
    setConnecting(true)
    setError(null)
    try {
      const { address, chainId: chain } = await connect()
      await attach(address, chain)
    } catch (e) {
      setError(readableError(e))
    } finally {
      setConnecting(false)
    }
  }

  /*//////////////////////////////////////////////////////////////
                             TRANSITIONS
  //////////////////////////////////////////////////////////////*/

  function celebrate(message: string, hash?: string, next?: View) {
    setConfirmation({ message, hash })
    setReturnTo(next ?? view)
    setView('confirm')
  }

  async function afterConfirm() {
    setConfirmation(null)
    if (returnTo === 'nim') {
      setView('nim')
      return
    }
    const loaded = await refresh()
    setView(loaded ? routeFor(loaded.sent, loaded.received, nimAddress) : returnTo)
  }

  /*//////////////////////////////////////////////////////////////
                                VIEWS
  //////////////////////////////////////////////////////////////*/

  if (!ready) return <Loading what="Driply" />

  if (view === 'confirm' && confirmation) {
    return (
      <Confirm
        chainId={chainId}
        message={confirmation.message}
        hash={confirmation.hash}
        onDone={() => void afterConfirm()}
      />
    )
  }

  if (!account) {
    return (
      <Connect onConnect={onConnect} busy={connecting} error={error} hasWallet={hasInjected()} />
    )
  }

  if (!supported) {
    return (
      <Screen>
        <div className="mt-16 space-y-6">
          <Notice tone="error">
            Driply isn't deployed on this network. Switch to {chainConfig(DEFAULT_CHAIN).name} to
            continue.
          </Notice>
          <Pill onClick={() => void switchChain(DEFAULT_CHAIN)}>
            Switch to {chainConfig(DEFAULT_CHAIN).name}
          </Pill>
        </div>
      </Screen>
    )
  }

  const body = () => {
    switch (view) {
      case 'create':
        return (
          <CreateDrip
            chainId={chainId}
            account={account}
            nimAddress={nimAddress}
            onDone={(m, h, next) => celebrate(m, h, next === 'nim' ? 'nim' : 'status')}
          />
        )
      case 'claim':
        return (
          <Claim
            chainId={chainId}
            account={account}
            drips={received}
            onDone={(m, h) => celebrate(m, h, 'claim')}
            onRefresh={() => void refresh()}
          />
        )
      case 'nim':
        return nimAddress ? (
          <NimStatus
            nimAddress={nimAddress}
            onCreate={() => setView('create')}
            onDone={(m) => celebrate(m, undefined, 'nim')}
          />
        ) : null
      case 'status':
      default:
        return (
          <Status
            chainId={chainId}
            account={account}
            drips={sent}
            onDone={(m, h) => celebrate(m, h, 'status')}
            onCreate={() => setView('create')}
            onRefresh={() => void refresh()}
          />
        )
    }
  }

  return (
    <>
      {body()}
      <TabBar
        view={view}
        setView={setView}
        receiving={received.length}
        sending={sent.length}
        nim={nimAddress ? listNimDrips(nimAddress).length : 0}
      />
    </>
  )
}

/**
 * Only appears once there is more than one place to be — a first-time sender
 * never sees navigation they don't need yet.
 */
function TabBar({
  view,
  setView,
  receiving,
  sending,
  nim,
}: {
  view: View
  setView: (v: View) => void
  receiving: number
  sending: number
  nim: number
}) {
  const tabs: { key: View; label: string }[] = []
  if (receiving) tabs.push({ key: 'claim', label: 'Receiving' })
  if (sending) tabs.push({ key: 'status', label: 'Sending' })
  if (nim) tabs.push({ key: 'nim', label: 'NIM' })
  tabs.push({ key: 'create', label: 'New' })

  if (tabs.length < 2) return null

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 flex justify-center px-6 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <nav className="pointer-events-auto flex gap-1 rounded-full bg-ink p-1 shadow-lg">
        {tabs.map((t) => (
          <button
            key={t.key}
            onClick={() => setView(t.key)}
            className={`rounded-full px-4 py-2 text-xs font-medium transition ${
              view === t.key ? 'bg-paper text-ink' : 'text-paper/60'
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  )
}
