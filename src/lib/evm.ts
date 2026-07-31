/**
 * EVM access through the Nimiq Pay host wallet.
 *
 * Nimiq Pay injects a standard EIP-1193 provider at `window.ethereum`, so the
 * app needs no connector library and no WalletConnect project id. Reads go
 * through a public RPC (so the Claim screen renders before the user has
 * approved anything); writes go through the host wallet, which shows its own
 * native approval dialog.
 */

import {
  createPublicClient,
  createWalletClient,
  custom,
  http,
  type Address,
  type PublicClient,
  type WalletClient,
} from 'viem'
import { sepolia } from 'viem/chains'
import { chainConfig, DEFAULT_CHAIN, NATIVE, SEPOLIA_ID } from '../config'
import { dripVaultAbi, erc20Abi } from './abi'
import type { Drip } from './drip'

const VIEM_CHAINS: Record<number, typeof sepolia> = { [SEPOLIA_ID]: sepolia }

export interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] | object }): Promise<unknown>
  on?(event: string, handler: (...args: unknown[]) => void): void
  removeListener?(event: string, handler: (...args: unknown[]) => void): void
}

export function getInjected(): Eip1193Provider | undefined {
  return (globalThis as { ethereum?: Eip1193Provider }).ethereum
}

export function hasInjected(): boolean {
  return !!getInjected()
}

/*//////////////////////////////////////////////////////////////
                               CLIENTS
//////////////////////////////////////////////////////////////*/

const readCache = new Map<number, PublicClient>()

/** Read-only client on a public RPC — works with no wallet present. */
export function publicClientFor(chainId: number = DEFAULT_CHAIN): PublicClient {
  const cached = readCache.get(chainId)
  if (cached) return cached
  const cfg = chainConfig(chainId)
  const client = createPublicClient({
    chain: VIEM_CHAINS[chainId] ?? sepolia,
    transport: http(cfg.rpcUrl),
  }) as PublicClient
  readCache.set(chainId, client)
  return client
}

export function walletClientFor(chainId: number, account: Address): WalletClient {
  const injected = getInjected()
  if (!injected) throw new Error('No wallet available')
  return createWalletClient({
    account,
    chain: VIEM_CHAINS[chainId] ?? sepolia,
    transport: custom(injected),
  })
}

/*//////////////////////////////////////////////////////////////
                            CONNECTION
//////////////////////////////////////////////////////////////*/

export async function connect(): Promise<{ address: Address; chainId: number }> {
  const injected = getInjected()
  if (!injected) {
    throw new Error(
      'No Ethereum wallet found. Open Driply inside Nimiq Pay — it injects the wallet for you.',
    )
  }
  const accounts = (await injected.request({ method: 'eth_requestAccounts' })) as string[]
  if (!accounts?.length) throw new Error('Wallet returned no accounts')
  const chainId = await currentChainId()
  return { address: accounts[0] as Address, chainId }
}

export async function currentAccount(): Promise<Address | null> {
  const injected = getInjected()
  if (!injected) return null
  try {
    const accounts = (await injected.request({ method: 'eth_accounts' })) as string[]
    return (accounts?.[0] as Address) ?? null
  } catch {
    return null
  }
}

export async function currentChainId(): Promise<number> {
  const injected = getInjected()
  if (!injected) return DEFAULT_CHAIN
  const hex = (await injected.request({ method: 'eth_chainId' })) as string
  return Number.parseInt(hex, 16)
}

/** Ask the host wallet to move to a chain Driply is deployed on. */
export async function switchChain(chainId: number): Promise<void> {
  const injected = getInjected()
  if (!injected) throw new Error('No wallet available')
  const cfg = chainConfig(chainId)
  const hexId = `0x${chainId.toString(16)}`
  try {
    await injected.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hexId }] })
  } catch (err) {
    // 4902 = chain unknown to the wallet; offer to add it, then retry.
    if ((err as { code?: number })?.code === 4902) {
      await injected.request({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: hexId,
            chainName: cfg.name,
            nativeCurrency: { name: cfg.nativeSymbol, symbol: cfg.nativeSymbol, decimals: 18 },
            rpcUrls: [cfg.rpcUrl],
            blockExplorerUrls: [cfg.explorer],
          },
        ],
      })
      return
    }
    throw err
  }
}

/*//////////////////////////////////////////////////////////////
                                READS
//////////////////////////////////////////////////////////////*/

export async function readDrip(chainId: number, dripId: bigint): Promise<Drip> {
  const cfg = chainConfig(chainId)
  const raw = await publicClientFor(chainId).readContract({
    address: cfg.vault,
    abi: dripVaultAbi,
    functionName: 'getDrip',
    args: [dripId],
  })
  return raw as unknown as Drip
}

export interface LoadedDrip {
  id: bigint
  drip: Drip
}

/** Every drip this address is involved in, on both sides, newest first. */
export async function loadDrips(
  chainId: number,
  account: Address,
): Promise<{ sent: LoadedDrip[]; received: LoadedDrip[] }> {
  const cfg = chainConfig(chainId)
  const client = publicClientFor(chainId)
  const base = { address: cfg.vault, abi: dripVaultAbi } as const

  const [sentIds, receivedIds] = await Promise.all([
    client.readContract({ ...base, functionName: 'dripsSentBy', args: [account] }),
    client.readContract({ ...base, functionName: 'dripsReceivedBy', args: [account] }),
  ])

  const hydrate = async (ids: readonly bigint[]): Promise<LoadedDrip[]> => {
    const drips = await Promise.all(ids.map((id) => readDrip(chainId, id)))
    return ids.map((id, i) => ({ id, drip: drips[i] })).reverse()
  }

  const [sent, received] = await Promise.all([
    hydrate(sentIds as readonly bigint[]),
    hydrate(receivedIds as readonly bigint[]),
  ])
  return { sent, received }
}

export async function tokenBalance(
  chainId: number,
  token: Address,
  account: Address,
): Promise<bigint> {
  const client = publicClientFor(chainId)
  if (token === NATIVE) return client.getBalance({ address: account })
  return (await client.readContract({
    address: token,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [account],
  })) as bigint
}

export async function allowance(chainId: number, token: Address, owner: Address): Promise<bigint> {
  if (token === NATIVE) return 2n ** 256n - 1n
  return (await publicClientFor(chainId).readContract({
    address: token,
    abi: erc20Abi,
    functionName: 'allowance',
    args: [owner, chainConfig(chainId).vault],
  })) as bigint
}

/*//////////////////////////////////////////////////////////////
                               WRITES
//////////////////////////////////////////////////////////////*/

const MAX_UINT = 2n ** 256n - 1n

async function send(
  chainId: number,
  account: Address,
  call: { address: Address; abi: readonly unknown[]; functionName: string; args: unknown[]; value?: bigint },
): Promise<`0x${string}`> {
  const wallet = walletClientFor(chainId, account)
  const client = publicClientFor(chainId)
  // Simulate first: turns a would-be on-chain revert into a readable message
  // *before* the user is asked to approve anything.
  const { request } = await client.simulateContract({
    account,
    address: call.address,
    abi: call.abi as never,
    functionName: call.functionName as never,
    args: call.args as never,
    value: call.value,
  })
  return wallet.writeContract(request as never)
}

export async function waitFor(chainId: number, hash: `0x${string}`) {
  return publicClientFor(chainId).waitForTransactionReceipt({ hash, confirmations: 1 })
}

export async function approveToken(chainId: number, account: Address, token: Address) {
  return send(chainId, account, {
    address: token,
    abi: erc20Abi,
    functionName: 'approve',
    args: [chainConfig(chainId).vault, MAX_UINT],
  })
}

export async function faucetToken(chainId: number, account: Address, token: Address) {
  return send(chainId, account, { address: token, abi: erc20Abi, functionName: 'faucet', args: [] })
}

export async function createDrip(
  chainId: number,
  account: Address,
  args: { recipient: Address; token: Address; ratePerSecond: bigint; amount: bigint },
) {
  return send(chainId, account, {
    address: chainConfig(chainId).vault,
    abi: dripVaultAbi,
    functionName: 'createDrip',
    args: [args.recipient, args.token, args.ratePerSecond, args.amount],
    value: args.token === NATIVE ? args.amount : 0n,
  })
}

export async function claimDrip(chainId: number, account: Address, dripId: bigint) {
  return send(chainId, account, {
    address: chainConfig(chainId).vault,
    abi: dripVaultAbi,
    functionName: 'claim',
    args: [dripId],
  })
}

export async function topUpDrip(
  chainId: number,
  account: Address,
  dripId: bigint,
  amount: bigint,
  token: Address,
) {
  return send(chainId, account, {
    address: chainConfig(chainId).vault,
    abi: dripVaultAbi,
    functionName: 'topUp',
    args: [dripId, amount],
    value: token === NATIVE ? amount : 0n,
  })
}

export async function setDripPaused(
  chainId: number,
  account: Address,
  dripId: bigint,
  paused: boolean,
) {
  return send(chainId, account, {
    address: chainConfig(chainId).vault,
    abi: dripVaultAbi,
    functionName: 'setPaused',
    args: [dripId, paused],
  })
}

export async function cancelDrip(chainId: number, account: Address, dripId: bigint) {
  return send(chainId, account, {
    address: chainConfig(chainId).vault,
    abi: dripVaultAbi,
    functionName: 'cancel',
    args: [dripId],
  })
}

/** Turn wallet/simulation errors into one short line a non-technical user can act on. */
export function readableError(err: unknown): string {
  const e = err as { shortMessage?: string; message?: string; code?: number }
  if (e?.code === 4001 || /rejected|denied/i.test(e?.message ?? '')) return 'Cancelled in your wallet.'
  const raw = e?.shortMessage || e?.message || 'Something went wrong.'
  const named: Record<string, string> = {
    NothingToClaim: 'Nothing has unlocked yet.',
    NotRecipient: 'Only the recipient can claim this drip.',
    NotSender: 'Only the sender can change this drip.',
    DripIsCancelled: 'This drip has been cancelled.',
    BadRecipient: "Enter a recipient address that isn't your own.",
    BadRate: 'Set a release rate above zero.',
    NoAmount: 'Enter an amount above zero.',
    NativeValueMismatch: 'Amount and sent value did not match.',
    TransferFailed: 'The token transfer failed — check your balance and allowance.',
  }
  for (const [k, v] of Object.entries(named)) if (raw.includes(k)) return v
  return raw.split('\n')[0].slice(0, 160)
}
