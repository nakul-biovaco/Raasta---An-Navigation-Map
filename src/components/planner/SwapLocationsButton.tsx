import { SwapVerticalIcon } from '../Icons'

interface SwapLocationsButtonProps {
  disabled: boolean
  onSwap: () => void
}

export function SwapLocationsButton({
  disabled,
  onSwap,
}: SwapLocationsButtonProps) {
  return (
    <div className="raasta-swap-row">
      <span className="raasta-swap-connector" aria-hidden="true" />
      <button
        type="button"
        className={`raasta-swap-btn ${disabled ? '' : 'is-ready'}`}
        disabled={disabled}
        onClick={onSwap}
        aria-label="Swap starting point and destination"
        title={
          disabled
            ? 'Select a starting point or destination to swap'
            : 'Swap starting point and destination'
        }
      >
        <SwapVerticalIcon className="raasta-icon-xs" />
      </button>
    </div>
  )
}
