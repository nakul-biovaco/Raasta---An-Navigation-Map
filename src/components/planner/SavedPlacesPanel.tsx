import { useState } from 'react'
import {
  loadSavedPlaces,
  saveSavedPlaces,
} from '../../services/sessionPersistence'
import type { PersistedSavedPlaces } from '../../services/sessionPersistence'
import type { GeolocationCoordinatesSnapshot } from '../../types/location'
import type { SelectedLocation } from '../../types/place'
import { BriefcaseIcon, CloseIcon, HomeIcon, MapPinIcon } from '../Icons'

interface SavedPlacesPanelProps {
  origin: SelectedLocation | null
  destination: SelectedLocation | null
  gpsPosition: GeolocationCoordinatesSnapshot | null
  onSelectOrigin: (location: SelectedLocation) => void
  onSelectDestination: (location: SelectedLocation) => void
  onSwitchToRouteTab: () => void
}

export function SavedPlacesPanel({
  origin,
  destination,
  gpsPosition,
  onSelectOrigin,
  onSelectDestination,
  onSwitchToRouteTab,
}: SavedPlacesPanelProps) {
  const [saved, setSaved] = useState<PersistedSavedPlaces>(() =>
    loadSavedPlaces(),
  )

  const commitSaved = (next: PersistedSavedPlaces) => {
    setSaved(next)
    saveSavedPlaces(next)
  }

  const candidatePlace: SelectedLocation | null =
    destination ??
    origin ??
    (gpsPosition
      ? {
          id: `gps-${gpsPosition.latitude.toFixed(4)}-${gpsPosition.longitude.toFixed(4)}`,
          name: gpsPosition.roadName
            ? `Near ${gpsPosition.roadName}`
            : 'Pinned GPS Location',
          address: `${gpsPosition.latitude.toFixed(5)}°, ${gpsPosition.longitude.toFixed(5)}°`,
          coordinates: {
            latitude: gpsPosition.latitude,
            longitude: gpsPosition.longitude,
          },
          provider: 'browser-gps',
        }
      : null)

  const assignSlot = (slot: 'home' | 'work') => {
    if (!candidatePlace) return
    commitSaved({
      ...saved,
      [slot]: {
        ...candidatePlace,
        id: `${slot}-${candidatePlace.id}`,
      },
    })
  }

  const clearSlot = (slot: 'home' | 'work') => {
    commitSaved({ ...saved, [slot]: null })
  }

  const bookmarkCurrent = () => {
    if (!candidatePlace) return
    const exists = saved.favorites.some(
      (f) =>
        Math.abs(f.coordinates.latitude - candidatePlace.coordinates.latitude) <
          1e-4 &&
        Math.abs(f.coordinates.longitude - candidatePlace.coordinates.longitude) <
          1e-4,
    )
    if (exists) return
    commitSaved({
      ...saved,
      favorites: [candidatePlace, ...saved.favorites].slice(0, 8),
    })
  }

  const removeFavorite = (id: string) => {
    commitSaved({
      ...saved,
      favorites: saved.favorites.filter((f) => f.id !== id),
    })
  }

  const applyPlace = (
    place: SelectedLocation,
    target: 'origin' | 'destination',
  ) => {
    if (target === 'origin') {
      onSelectOrigin(place)
    } else {
      onSelectDestination(place)
    }
    onSwitchToRouteTab()
  }

  return (
    <section
      className="raasta-saved-panel"
      aria-labelledby="raasta-saved-heading"
    >
      <div className="raasta-section-header">
        <h2 id="raasta-saved-heading" className="raasta-section-title">
          Saved Locations
        </h2>
        {candidatePlace && (
          <button
            type="button"
            className="raasta-inline-action"
            onClick={bookmarkCurrent}
            title={`Bookmark ${candidatePlace.name}`}
          >
            + Bookmark current
          </button>
        )}
      </div>

      <div className="raasta-saved-list">
        {(
          [
            { key: 'home', label: 'Home', Icon: HomeIcon, value: saved.home },
            {
              key: 'work',
              label: 'Work',
              Icon: BriefcaseIcon,
              value: saved.work,
            },
          ] as const
        ).map(({ key, label, Icon, value }) => (
          <div key={key} className="raasta-saved-row">
            <div className="raasta-saved-row-main">
              <span className="raasta-place-icon-wrap" aria-hidden="true">
                <Icon className="raasta-icon-sm" />
              </span>
              <div className="raasta-place-copy">
                <span className="raasta-place-label">{label}</span>
                <span className="raasta-place-hint">
                  {value ? value.name : 'Not set yet'}
                </span>
              </div>
            </div>

            <div className="raasta-saved-row-actions">
              {value ? (
                <>
                  <button
                    type="button"
                    className="raasta-saved-pill-btn"
                    onClick={() => applyPlace(value, 'origin')}
                    title={`Use ${label} as starting point`}
                  >
                    Start
                  </button>
                  <button
                    type="button"
                    className="raasta-saved-pill-btn is-accent"
                    onClick={() => applyPlace(value, 'destination')}
                    title={`Navigate to ${label}`}
                  >
                    Go
                  </button>
                  <button
                    type="button"
                    className="raasta-selected-remove"
                    onClick={() => clearSlot(key)}
                    aria-label={`Clear ${label}`}
                  >
                    <CloseIcon className="raasta-icon-xs" />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="raasta-saved-pill-btn"
                  disabled={!candidatePlace}
                  onClick={() => assignSlot(key)}
                  title={
                    candidatePlace
                      ? `Save ${candidatePlace.name} as ${label}`
                      : 'Select a destination, origin, or GPS fix first'
                  }
                >
                  Set
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {saved.favorites.length > 0 && (
        <div className="raasta-bookmarks-block">
          <h3 className="raasta-subsection-label">Bookmarks</h3>
          <div className="raasta-saved-list">
            {saved.favorites.map((fav) => (
              <div key={fav.id} className="raasta-saved-row">
                <div className="raasta-saved-row-main">
                  <span className="raasta-place-icon-wrap" aria-hidden="true">
                    <MapPinIcon className="raasta-icon-sm" />
                  </span>
                  <div className="raasta-place-copy">
                    <span className="raasta-place-label">{fav.name}</span>
                    <span className="raasta-place-hint">{fav.address}</span>
                  </div>
                </div>
                <div className="raasta-saved-row-actions">
                  <button
                    type="button"
                    className="raasta-saved-pill-btn"
                    onClick={() => applyPlace(fav, 'origin')}
                  >
                    Start
                  </button>
                  <button
                    type="button"
                    className="raasta-saved-pill-btn is-accent"
                    onClick={() => applyPlace(fav, 'destination')}
                  >
                    Go
                  </button>
                  <button
                    type="button"
                    className="raasta-selected-remove"
                    onClick={() => removeFavorite(fav.id)}
                    aria-label={`Remove ${fav.name}`}
                  >
                    <CloseIcon className="raasta-icon-xs" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {!candidatePlace && (
        <p className="raasta-saved-helper">
          Search a location or turn on My Location to save places for one-tap
          routing.
        </p>
      )}
    </section>
  )
}
