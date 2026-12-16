/**
 * Zero-dependency binary Mapbox Vector Tile v2 (.pbf) decoder written from scratch.
 * Extracts only the `transportation` and `transportation_name` layers needed for routing
 * so unused map layers (buildings, water, landuse, POIs) are skipped cleanly.
 */

export interface MvtPoint {
  x: number
  y: number
}

export interface MvtRoadFeature {
  id: number
  extent: number
  properties: Record<string, string | number | boolean>
  lines: MvtPoint[][]
}

export interface DecodedTransportTile {
  roads: MvtRoadFeature[]
  roadNames: MvtRoadFeature[]
}

export interface MvtPoiFeature {
  id: number
  extent: number
  properties: Record<string, string | number | boolean>
  point: MvtPoint
}

const WIRE_VARINT = 0
const WIRE_FIXED64 = 1
const WIRE_BYTES = 2
const WIRE_FIXED32 = 5

const GEOM_POINT = 1
const GEOM_LINESTRING = 2

const CMD_MOVE_TO = 1
const CMD_LINE_TO = 2
const CMD_CLOSE_PATH = 7

const utf8Decoder = new TextDecoder()

class WireReader {
  pos = 0
  private readonly view: DataView

  constructor(private readonly buf: Uint8Array) {
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  }

  readVarint32(): number {
    let result = 0
    let shift = 0
    while (this.pos < this.buf.length) {
      const byte = this.buf[this.pos++]!
      result |= (byte & 0x7f) << shift
      if ((byte & 0x80) === 0) {
        return result >>> 0
      }
      shift += 7
      if (shift > 35) break
    }
    return this.readVarintSlow()
  }

  private readVarintSlow(): number {
    // Finish discarding high bits up to 64-bit integer cleanly
    let result = 0n
    let shift = 0n
    // Fallback shouldn't be hit in normal 32-bit calls; handle safely
    while (this.pos < this.buf.length) {
      const byte = this.buf[this.pos++]!
      result |= BigInt(byte & 0x7f) << shift
      if ((byte & 0x80) === 0) {
        return Number(result)
      }
      shift += 7n
    }
    return Number(result)
  }

  readVarintBigInt(): bigint {
    let result = 0n
    let shift = 0n
    while (this.pos < this.buf.length) {
      const byte = this.buf[this.pos++]!
      result |= BigInt(byte & 0x7f) << shift
      if ((byte & 0x80) === 0) {
        return result
      }
      shift += 7n
    }
    return result
  }

  readSVarintNumber(): number {
    const u = this.readVarintBigInt()
    const signed = (u & 1n) !== 0n ? -(u >> 1n) - 1n : u >> 1n
    return Number(signed)
  }

  readString(byteLen: number): string {
    const start = this.pos
    this.pos += byteLen
    return utf8Decoder.decode(this.buf.subarray(start, this.pos))
  }

  readSlice(byteLen: number): Uint8Array {
    const start = this.pos
    this.pos += byteLen
    return this.buf.subarray(start, this.pos)
  }

  readFloat(): number {
    const val = this.view.getFloat32(this.pos, true)
    this.pos += 4
    return val
  }

  readDouble(): number {
    const val = this.view.getFloat64(this.pos, true)
    this.pos += 8
    return val
  }

  skipField(wireType: number): void {
    switch (wireType) {
      case WIRE_VARINT:
        this.readVarintBigInt()
        return
      case WIRE_FIXED64:
        this.pos += 8
        return
      case WIRE_BYTES: {
        const len = this.readVarint32()
        this.pos += len
        return
      }
      case WIRE_FIXED32:
        this.pos += 4
        return
      default:
        throw new Error(`Unsupported protobuf wire type: ${wireType}`)
    }
  }
}

function parseLayerValue(buf: Uint8Array): string | number | boolean {
  const reader = new WireReader(buf)
  let result: string | number | boolean = ''
  while (reader.pos < buf.length) {
    const tag = reader.readVarint32()
    const field = tag >>> 3
    const wire = tag & 0x7
    switch (field) {
      case 1: // string_value
        result = reader.readString(reader.readVarint32())
        break
      case 2: // float_value
        result = reader.readFloat()
        break
      case 3: // double_value
        result = reader.readDouble()
        break
      case 4: // int_value
        result = Number(BigInt.asIntN(64, reader.readVarintBigInt()))
        break
      case 5: // uint_value
        result = Number(reader.readVarintBigInt())
        break
      case 6: // sint_value
        result = reader.readSVarintNumber()
        break
      case 7: // bool_value
        result = reader.readVarint32() !== 0
        break
      default:
        reader.skipField(wire)
        break
    }
  }
  return result
}

function unzigzag32(v: number): number {
  return (v >>> 1) ^ -(v & 1)
}

function decodeLineGeometry(packedBytes: Uint8Array): MvtPoint[][] {
  const reader = new WireReader(packedBytes)
  const lines: MvtPoint[][] = []
  let currentLine: MvtPoint[] = []
  let cmd = 0
  let length = 0
  let x = 0
  let y = 0

  while (reader.pos < packedBytes.length) {
    if (length <= 0) {
      const cmdInt = reader.readVarint32()
      cmd = cmdInt & 0x7
      length = cmdInt >> 3
      if (cmd === CMD_CLOSE_PATH) {
        if (currentLine.length > 0) {
          const first = currentLine[0]!
          currentLine.push({ x: first.x, y: first.y })
        }
        length = 0
        continue
      }
    }

    length -= 1
    x += unzigzag32(reader.readVarint32())
    y += unzigzag32(reader.readVarint32())

    if (cmd === CMD_MOVE_TO) {
      if (currentLine.length >= 2) {
        lines.push(currentLine)
      }
      currentLine = [{ x, y }]
    } else if (cmd === CMD_LINE_TO) {
      currentLine.push({ x, y })
    }
  }

  if (currentLine.length >= 2) {
    lines.push(currentLine)
  }

  return lines
}

function decodeFeature(
  buf: Uint8Array,
  extent: number,
  keys: string[],
  values: Array<string | number | boolean>,
): MvtRoadFeature | null {
  const reader = new WireReader(buf)
  let id = 0
  let type = 0
  let tagsSlice: Uint8Array | null = null
  let geomSlice: Uint8Array | null = null

  while (reader.pos < buf.length) {
    const tag = reader.readVarint32()
    const field = tag >>> 3
    const wire = tag & 0x7
    switch (field) {
      case 1:
        id = Number(reader.readVarintBigInt())
        break
      case 2:
        tagsSlice = reader.readSlice(reader.readVarint32())
        break
      case 3:
        type = reader.readVarint32()
        break
      case 4:
        geomSlice = reader.readSlice(reader.readVarint32())
        break
      default:
        reader.skipField(wire)
        break
    }
  }

  if (type !== GEOM_LINESTRING || !geomSlice) {
    return null
  }

  const properties: Record<string, string | number | boolean> = {}
  if (tagsSlice) {
    const tagReader = new WireReader(tagsSlice)
    while (tagReader.pos < tagsSlice.length) {
      const kIdx = tagReader.readVarint32()
      if (tagReader.pos >= tagsSlice.length) break
      const vIdx = tagReader.readVarint32()
      const key = keys[kIdx]
      const val = values[vIdx]
      if (key !== undefined && val !== undefined) {
        properties[key] = val
      }
    }
  }

  const cls = properties.class
  if (
    typeof cls === 'string' &&
    cls !== 'motorway' &&
    cls !== 'motorway_link' &&
    cls !== 'trunk' &&
    cls !== 'trunk_link' &&
    cls !== 'primary' &&
    cls !== 'primary_link' &&
    cls !== 'secondary' &&
    cls !== 'secondary_link' &&
    cls !== 'tertiary' &&
    cls !== 'tertiary_link' &&
    cls !== 'minor' &&
    cls !== 'unclassified' &&
    cls !== 'service' &&
    cls !== 'track' &&
    cls !== 'path'
  ) {
    return null
  }

  const lines = decodeLineGeometry(geomSlice)
  if (lines.length === 0) {
    return null
  }

  return { id, extent, properties, lines }
}

function decodeLayer(
  buf: Uint8Array,
): { name: string; features: MvtRoadFeature[] } | null {
  const reader = new WireReader(buf)
  let name = ''
  let extent = 4096
  const rawFeatures: Uint8Array[] = []
  const keys: string[] = []
  const values: Array<string | number | boolean> = []
  let aborted = false

  while (reader.pos < buf.length) {
    const tag = reader.readVarint32()
    const field = tag >>> 3
    const wire = tag & 0x7
    switch (field) {
      case 1:
        name = reader.readString(reader.readVarint32())
        if (name !== 'transportation' && name !== 'transportation_name') {
          aborted = true
        }
        break
      case 2:
        rawFeatures.push(reader.readSlice(reader.readVarint32()))
        break
      case 3:
        keys.push(reader.readString(reader.readVarint32()))
        break
      case 4:
        values.push(parseLayerValue(reader.readSlice(reader.readVarint32())))
        break
      case 5:
        extent = reader.readVarint32()
        break
      default:
        reader.skipField(wire)
        break
    }
    if (aborted) {
      return null
    }
  }

  if (name !== 'transportation' && name !== 'transportation_name') {
    return null
  }

  const features: MvtRoadFeature[] = []
  for (const raw of rawFeatures) {
    const parsed = decodeFeature(raw, extent, keys, values)
    if (parsed) {
      features.push(parsed)
    }
  }

  return { name, features }
}

/**
 * Parses an unzipped Mapbox Vector Tile binary buffer and returns decoded
 * `transportation` and `transportation_name` LineString features.
 */
export function decodeTransportVectorTile(
  buf: Uint8Array,
): DecodedTransportTile {
  const reader = new WireReader(buf)
  const roads: MvtRoadFeature[] = []
  const roadNames: MvtRoadFeature[] = []

  while (reader.pos < buf.length) {
    const tag = reader.readVarint32()
    const field = tag >>> 3
    const wire = tag & 0x7
    if (field === 3 && wire === WIRE_BYTES) {
      const layerSlice = reader.readSlice(reader.readVarint32())
      const layer = decodeLayer(layerSlice)
      if (!layer) continue
      if (layer.name === 'transportation') {
        roads.push(...layer.features)
      } else if (layer.name === 'transportation_name') {
        roadNames.push(...layer.features)
      }
    } else {
      reader.skipField(wire)
    }
  }

  return { roads, roadNames }
}

function decodePointGeometry(packedBytes: Uint8Array): MvtPoint | null {
  const reader = new WireReader(packedBytes)
  if (reader.pos >= packedBytes.length) return null
  const cmdInt = reader.readVarint32()
  const cmd = cmdInt & 0x7
  const length = cmdInt >> 3
  if (cmd !== CMD_MOVE_TO || length < 1 || reader.pos >= packedBytes.length) {
    return null
  }
  const x = unzigzag32(reader.readVarint32())
  const y = unzigzag32(reader.readVarint32())
  return { x, y }
}

function decodePoiFeature(
  buf: Uint8Array,
  extent: number,
  keys: string[],
  values: Array<string | number | boolean>,
): MvtPoiFeature | null {
  const reader = new WireReader(buf)
  let id = 0
  let type = 0
  let tagsSlice: Uint8Array | null = null
  let geomSlice: Uint8Array | null = null

  while (reader.pos < buf.length) {
    const tag = reader.readVarint32()
    const field = tag >>> 3
    const wire = tag & 0x7
    switch (field) {
      case 1:
        id = Number(reader.readVarintBigInt())
        break
      case 2:
        tagsSlice = reader.readSlice(reader.readVarint32())
        break
      case 3:
        type = reader.readVarint32()
        break
      case 4:
        geomSlice = reader.readSlice(reader.readVarint32())
        break
      default:
        reader.skipField(wire)
        break
    }
  }

  if (type !== GEOM_POINT || !geomSlice) {
    return null
  }

  const properties: Record<string, string | number | boolean> = {}
  if (tagsSlice) {
    const tagReader = new WireReader(tagsSlice)
    while (tagReader.pos < tagsSlice.length) {
      const kIdx = tagReader.readVarint32()
      if (tagReader.pos >= tagsSlice.length) break
      const vIdx = tagReader.readVarint32()
      const key = keys[kIdx]
      const val = values[vIdx]
      if (key !== undefined && val !== undefined) {
        properties[key] = val
      }
    }
  }

  const cls = String(properties.class ?? '').toLowerCase()
  const sub = String(properties.subclass ?? '').toLowerCase()
  if (
    cls !== 'fuel' &&
    sub !== 'fuel' &&
    cls !== 'hospital' &&
    sub !== 'hospital' &&
    sub !== 'clinic' &&
    sub !== 'doctors'
  ) {
    return null
  }

  const point = decodePointGeometry(geomSlice)
  if (!point) return null

  return { id, extent, properties, point }
}

function decodePoiLayer(buf: Uint8Array): MvtPoiFeature[] | null {
  const reader = new WireReader(buf)
  let name = ''
  let extent = 4096
  const rawFeatures: Uint8Array[] = []
  const keys: string[] = []
  const values: Array<string | number | boolean> = []
  let aborted = false

  while (reader.pos < buf.length) {
    const tag = reader.readVarint32()
    const field = tag >>> 3
    const wire = tag & 0x7
    switch (field) {
      case 1:
        name = reader.readString(reader.readVarint32())
        if (name !== 'poi') {
          aborted = true
        }
        break
      case 2:
        rawFeatures.push(reader.readSlice(reader.readVarint32()))
        break
      case 3:
        keys.push(reader.readString(reader.readVarint32()))
        break
      case 4:
        values.push(parseLayerValue(reader.readSlice(reader.readVarint32())))
        break
      case 5:
        extent = reader.readVarint32()
        break
      default:
        reader.skipField(wire)
        break
    }
    if (aborted) return null
  }

  if (name !== 'poi') return null

  const out: MvtPoiFeature[] = []
  for (const raw of rawFeatures) {
    const feat = decodePoiFeature(raw, extent, keys, values)
    if (feat) out.push(feat)
  }
  return out
}

/**
 * Extracts verified fuel & hospital/clinic Point POIs from an unzipped OpenFreeMap MVT buffer.
 */
export function decodePoiVectorTile(buf: Uint8Array): MvtPoiFeature[] {
  const reader = new WireReader(buf)
  const pois: MvtPoiFeature[] = []

  while (reader.pos < buf.length) {
    const tag = reader.readVarint32()
    const field = tag >>> 3
    const wire = tag & 0x7
    if (field === 3 && wire === WIRE_BYTES) {
      const layerSlice = reader.readSlice(reader.readVarint32())
      const parsed = decodePoiLayer(layerSlice)
      if (parsed && parsed.length > 0) {
        pois.push(...parsed)
      }
    } else {
      reader.skipField(wire)
    }
  }

  return pois
}
