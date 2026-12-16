import type { LngLatCoordinate } from '@raasta/shared-types'

const FLEX_DECODING_TABLE = [
  62, -1, -1, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, -1, -1, -1, -1, -1, -1,
  -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
  21, 22, 23, 24, 25, -1, -1, -1, -1, 63, -1, 26, 27, 28, 29, 30, 31, 32, 33,
  34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51,
]

const FLEX_FORMAT_VERSION = 1n

function decodeFlexChar(char: string): number {
  const code = char.charCodeAt(0)
  const asciiOffset = code - 45
  if (asciiOffset < 0 || asciiOffset >= FLEX_DECODING_TABLE.length) {
    throw new Error('Malformed HERE flexible polyline character.')
  }
  const value = FLEX_DECODING_TABLE[asciiOffset]
  if (value === undefined || value < 0) {
    throw new Error('Malformed HERE flexible polyline character.')
  }
  return value
}

function decodeUnsignedVarintBigInt(
  encoded: string,
  startIndex: number,
): [bigint, number] {
  let result = 0n
  let shift = 0n
  let index = startIndex

  while (index < encoded.length) {
    const value = decodeFlexChar(encoded[index]!)
    index += 1
    result |= BigInt(value & 0x1f) << shift
    if ((value & 0x20) === 0) {
      return [result, index]
    }
    shift += 5n
  }

  throw new Error('Truncated HERE flexible polyline varint payload.')
}

function toSignedBigInt(val: bigint): bigint {
  return (val & 1n) !== 0n ? ~(val >> 1n) : val >> 1n
}

function assertValidLngLat(lng: number, lat: number): void {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    throw new Error('Decoded route coordinate is outside valid WGS84 bounds.')
  }
}

/**
 * Decodes a HERE Flexible Polyline string into GeoJSON [longitude, latitude] coordinates.
 * Uses BigInt varint shifts to avoid 32-bit signed integer overflow.
 */
export function decodeHereFlexiblePolyline(
  encoded: string,
): LngLatCoordinate[] {
  if (typeof encoded !== 'string' || encoded.trim().length === 0) {
    throw new Error('Empty HERE flexible polyline string.')
  }

  let index = 0
  const [version, afterVersion] = decodeUnsignedVarintBigInt(encoded, index)
  index = afterVersion
  if (version !== FLEX_FORMAT_VERSION) {
    throw new Error(
      `Unsupported HERE flexible polyline version: ${version.toString()}`,
    )
  }

  const [header, afterHeader] = decodeUnsignedVarintBigInt(encoded, index)
  index = afterHeader

  const precision = Number(header & 15n)
  const thirdDim = Number((header >> 4n) & 7n)
  const factor = 10 ** precision

  if (!Number.isFinite(factor) || precision > 11) {
    throw new Error('Invalid HERE flexible polyline precision header.')
  }

  const coordinates: LngLatCoordinate[] = []
  let lastLat = 0n
  let lastLng = 0n

  while (index < encoded.length) {
    const [uLat, afterLat] = decodeUnsignedVarintBigInt(encoded, index)
    index = afterLat
    const [uLng, afterLng] = decodeUnsignedVarintBigInt(encoded, index)
    index = afterLng

    lastLat += toSignedBigInt(uLat)
    lastLng += toSignedBigInt(uLng)

    if (thirdDim !== 0) {
      const [, afterZ] = decodeUnsignedVarintBigInt(encoded, index)
      index = afterZ
    }

    const lat = Number(lastLat) / factor
    const lng = Number(lastLng) / factor
    assertValidLngLat(lng, lat)
    coordinates.push([lng, lat])
  }

  return coordinates
}

function decodeStandardSignedVarint(
  encoded: string,
  startIndex: number,
): [bigint, number] {
  let result = 0n
  let shift = 0n
  let index = startIndex

  while (index < encoded.length) {
    const chunk = encoded.charCodeAt(index) - 63
    if (chunk < 0) {
      throw new Error('Malformed encoded polyline character.')
    }
    index += 1
    result |= BigInt(chunk & 0x1f) << shift
    if ((chunk & 0x20) === 0) {
      return [toSignedBigInt(result), index]
    }
    shift += 5n
  }

  throw new Error('Truncated encoded polyline payload.')
}

/**
 * Decodes Google/GraphHopper polyline5 or Valhalla polyline6 into GeoJSON [longitude, latitude] coordinates.
 */
export function decodeEncodedPolyline(
  encoded: string,
  precision: 5 | 6 = 5,
): LngLatCoordinate[] {
  if (typeof encoded !== 'string' || encoded.trim().length === 0) {
    throw new Error('Empty encoded polyline string.')
  }

  const factor = 10 ** precision
  const coordinates: LngLatCoordinate[] = []
  let index = 0
  let lat = 0n
  let lng = 0n

  while (index < encoded.length) {
    const [latDelta, afterLat] = decodeStandardSignedVarint(encoded, index)
    index = afterLat
    const [lngDelta, afterLng] = decodeStandardSignedVarint(encoded, index)
    index = afterLng

    lat += latDelta
    lng += lngDelta

    const latNum = Number(lat) / factor
    const lngNum = Number(lng) / factor
    assertValidLngLat(lngNum, latNum)
    coordinates.push([lngNum, latNum])
  }

  return coordinates
}

/**
 * Merges consecutive route section LineStrings while avoiding duplicate stitch points.
 */
export function mergeLineStringCoordinates(
  segments: LngLatCoordinate[][],
): LngLatCoordinate[] {
  const merged: LngLatCoordinate[] = []

  for (const segment of segments) {
    for (const point of segment) {
      const prev = merged[merged.length - 1]
      if (
        prev &&
        Math.abs(prev[0] - point[0]) < 1e-9 &&
        Math.abs(prev[1] - point[1]) < 1e-9
      ) {
        continue
      }
      merged.push(point)
    }
  }

  return merged
}
