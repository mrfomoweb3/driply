import { Headline, Notice, Pill, Screen, Spacer } from '../ui/primitives'

/**
 * First run. One job: get the user into the app. Everything explanatory is
 * three short lines, because the person opening this already knows why they
 * are here — someone sent them a link, or they want to set support up.
 */
export function Connect({
  onConnect,
  busy,
  error,
  hasWallet,
}: {
  onConnect: () => void
  busy: boolean
  error: string | null
  hasWallet: boolean
}) {
  return (
    <Screen>
      <p className="label">Driply</p>

      <div className="mt-10">
        <Headline
          parts={[
            ['SEND', true],
            ['AN', false],
            ['ALLOWANCE,', true],
            ['NOT A', false],
            ['LUMP SUM', true],
          ]}
        />
      </div>

      <p className="mt-6 max-w-[22rem] text-sm leading-relaxed font-light text-ash">
        Lock money for someone you support and set the pace it unlocks. They withdraw what has
        unlocked, whenever they want. Nothing to remember, no monthly transfer to make, and no way
        to spend it all in one go.
      </p>

      <Spacer />

      {!hasWallet && (
        <div className="mb-4">
          <Notice>
            No wallet detected. Driply is a Nimiq Pay Mini App — open it inside Nimiq Pay and the
            wallet connects itself. You can still browse here in read-only mode.
          </Notice>
        </div>
      )}

      {error && (
        <div className="mb-4">
          <Notice tone="error">{error}</Notice>
        </div>
      )}

      <Pill onClick={onConnect} busy={busy}>
        Connect wallet
      </Pill>

      <p className="mt-4 text-center text-xs font-light text-ash">
        Driply never holds your keys. Every action is approved in Nimiq Pay.
      </p>
    </Screen>
  )
}
