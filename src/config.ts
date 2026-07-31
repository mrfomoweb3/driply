/**
 * Deployment + token configuration.
 *
 * Everything here is public on-chain data. No keys, no secrets: the app never
 * holds a private key, it only ever asks the Nimiq Pay host wallet to sign.
 */

export const SEPOLIA_ID = 11155111

export interface ChainConfig {
  id: number
  name: string
  /** Public RPC used for reads before/without a wallet connection. */
  rpcUrl: string
  explorer: string
  vault: `0x${string}`
  nativeSymbol: string
  tokens: TokenConfig[]
}

export interface TokenConfig {
  /** address(0) means the chain's native coin. */
  address: `0x${string}`
  symbol: string
  decimals: number
  /** Testnet stand-ins expose a public faucet() so the demo is self-serve. */
  faucet?: boolean
  note?: string
}

export const NATIVE = '0x0000000000000000000000000000000000000000' as const

export const CHAINS: Record<number, ChainConfig> = {
  [SEPOLIA_ID]: {
    id: SEPOLIA_ID,
    name: 'Sepolia',
    rpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com',
    explorer: 'https://sepolia.etherscan.io',
    vault: '0xf4817d663A88701e81eC20D82c074872C91086dD',
    nativeSymbol: 'ETH',
    tokens: [
      {
        address: '0xdCEaddC6De5612e008e39e9D0A249f8af9425bC4',
        symbol: 'dUSDT',
        decimals: 6,
        faucet: true,
        note: 'Demo USDT — Sepolia has no canonical USDT. Same 6 decimals and the same no-return-data quirk as the real thing.',
      },
      { address: NATIVE, symbol: 'ETH', decimals: 18 },
    ],
  },
}

export const DEFAULT_CHAIN = SEPOLIA_ID

export function chainConfig(id: number | undefined): ChainConfig {
  return CHAINS[id ?? DEFAULT_CHAIN] ?? CHAINS[DEFAULT_CHAIN]
}

export function findToken(chainId: number, address: string): TokenConfig {
  const cfg = chainConfig(chainId)
  const hit = cfg.tokens.find((t) => t.address.toLowerCase() === address.toLowerCase())
  // An unknown token is still streamable; fall back to a neutral 18dp display.
  return hit ?? { address: address as `0x${string}`, symbol: 'TOKEN', decimals: 18 }
}

/** Release-rate presets, phrased the way people actually think about support money. */
export const PERIODS = [
  { label: 'day', seconds: 86_400 },
  { label: 'week', seconds: 604_800 },
  { label: 'month', seconds: 2_592_000 },
] as const

export type Period = (typeof PERIODS)[number]
