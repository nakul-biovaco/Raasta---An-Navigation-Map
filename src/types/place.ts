export interface PlaceCoordinates {
  latitude: number
  longitude: number
}

export interface PlaceResult {
  id: string
  name: string
  address: string
  latitude: number
  longitude: number
  countryCode?: string
  city?: string
  state?: string
  postcode?: string
  placeType?: string
  provider: string
}

export interface SelectedLocation {
  id: string
  name: string
  address: string
  coordinates: PlaceCoordinates
  countryCode?: string
  city?: string
  state?: string
  postcode?: string
  provider: string
}

export function toSelectedLocation(place: PlaceResult): SelectedLocation {
  return {
    id: place.id,
    name: place.name,
    address: place.address,
    coordinates: {
      latitude: place.latitude,
      longitude: place.longitude,
    },
    ...(place.countryCode ? { countryCode: place.countryCode } : {}),
    ...(place.city ? { city: place.city } : {}),
    ...(place.state ? { state: place.state } : {}),
    ...(place.postcode ? { postcode: place.postcode } : {}),
    provider: place.provider,
  }
}
