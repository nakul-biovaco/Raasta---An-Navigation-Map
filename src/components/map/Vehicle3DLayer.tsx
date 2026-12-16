import { useEffect } from 'react'
import type { RefObject } from 'react'
import { MercatorCoordinate } from 'maplibre-gl'
import type {
  CustomLayerInterface,
  CustomRenderMethodInput,
  Map as MapLibreMap,
} from 'maplibre-gl'
import type { SupportedRouteVehicle } from '../../hooks/useRouteCalculation'
import { getVehicleMeshData } from '../../utils/vehicle3DMesh'

const VEHICLE_3D_LAYER_ID = 'raasta-3d-vehicle-layer'
const FLOATS_PER_VERTEX = 14
const BYTES_PER_FLOAT = 4
const STRIDE_BYTES = FLOATS_PER_VERTEX * BYTES_PER_FLOAT

export interface VehiclePose {
  visible: boolean
  longitude: number
  latitude: number
  bearingDeg: number
  rollDeg: number
  pitchDeg?: number
  brakeIntensity?: number
  speedKmh: number
  sizeScale: number
  vehicleType: SupportedRouteVehicle
  isMoving: boolean
}

interface Vehicle3DLayerProps {
  mapRef: RefObject<MapLibreMap | null>
  isStyleReady: boolean
  styleRevision: number
  poseRef: RefObject<VehiclePose>
}

interface CompiledGpuMesh {
  buffer: WebGLBuffer
  vertexCount: number
}

const VERTEX_SHADER_SRC = `#version 300 es
precision highp float;

in vec3 a_pos;
in vec3 a_normal;
in vec4 a_color;
in float a_emissive;
in float a_matFlag;
in vec2 a_axleYZ;

uniform mat4 u_mvpMatrix;
uniform float u_cosHeading;
uniform float u_sinHeading;
uniform float u_cosRoll;
uniform float u_sinRoll;
uniform float u_cosPitch;
uniform float u_sinPitch;
uniform float u_wheelAngleRad;

out vec3 v_worldNormal;
out vec4 v_color;
out float v_emissive;
out float v_matFlag;
out float v_localZ;

void main() {
  vec3 pos = a_pos;
  vec3 nrm = a_normal;

  // Spin alloy spokes, lug pattern & tread ribs physically around wheel axle (Y-Z plane)
  if (a_matFlag > 5.5) {
    float cw = cos(u_wheelAngleRad);
    float sw = sin(u_wheelAngleRad);
    float dy = pos.y - a_axleYZ.x;
    float dz = pos.z - a_axleYZ.y;
    pos.y = a_axleYZ.x + dy * cw + dz * sw;
    pos.z = a_axleYZ.y - dy * sw + dz * cw;

    float nyRot = nrm.y * cw + nrm.z * sw;
    float nzRot = -nrm.y * sw + nrm.z * cw;
    nrm.y = nyRot;
    nrm.z = nzRot;
  }

  // Apply longitudinal brake-dive / acceleration-squat pitch (except flat ground shadows)
  if (a_matFlag < 2.5 || a_matFlag > 3.5) {
    float pyPitch = pos.y * u_cosPitch - pos.z * u_sinPitch;
    float pzPitch = pos.y * u_sinPitch + pos.z * u_cosPitch;
    pos.y = pyPitch;
    pos.z = pzPitch;

    float nyPitch = nrm.y * u_cosPitch - nrm.z * u_sinPitch;
    float nzPitch = nrm.y * u_sinPitch + nrm.z * u_cosPitch;
    nrm.y = nyPitch;
    nrm.z = nzPitch;
  }

  gl_Position = u_mvpMatrix * vec4(pos, 1.0);

  // Transform normal by roll then geographic heading into ENU world frame
  float rx = nrm.x * u_cosRoll + nrm.z * u_sinRoll;
  float rz = -nrm.x * u_sinRoll + nrm.z * u_cosRoll;
  float nx = rx * u_cosHeading + nrm.y * u_sinHeading;
  float ny = -rx * u_sinHeading + nrm.y * u_cosHeading;
  v_worldNormal = normalize(vec3(nx, ny, rz));
  v_color = a_color;
  v_emissive = a_emissive;
  v_matFlag = a_matFlag;
  v_localZ = pos.z;
}
`

const FRAGMENT_SHADER_SRC = `#version 300 es
precision highp float;

in vec3 v_worldNormal;
in vec4 v_color;
in float v_emissive;
in float v_matFlag;
in float v_localZ;

uniform vec3 u_viewDir;
uniform float u_brakeGlow;

out vec4 outColor;

void main() {
  // Ground contact & cast shadows (MAT_SHADOW == 3): zero specular, pure soft road darkening
  if (v_matFlag > 2.5 && v_matFlag < 3.5) {
    outColor = v_color;
    return;
  }

  vec3 n = normalize(v_worldNormal);
  vec3 viewVec = normalize(u_viewDir);
  vec3 sunDir = normalize(vec3(0.42, 0.36, 0.84));
  vec3 fillDir = normalize(vec3(-0.55, -0.45, 0.58));

  float keyLight = max(dot(n, sunDir), 0.0);
  float backFill = abs(dot(n, sunDir)) * 0.22;
  float skyFill = abs(dot(n, fillDir)) * 0.34;
  float aoFactor = clamp(0.68 + v_localZ * 0.24, 0.68, 1.04);

  vec3 halfVec = normalize(sunDir + viewVec);
  float ndotv = clamp(abs(dot(n, viewVec)), 0.0, 1.0);
  float fresnel = pow(1.0 - ndotv, 3.2);

  // Material-specific BRDF parameters
  float specPower = 30.0;
  float specGain = 0.26;
  float clearcoatGain = 0.16;

  if (v_matFlag > 0.5 && v_matFlag < 1.5) {
    // Automotive tinted glass: sharp sky reflection mirror sheen
    specPower = 64.0;
    specGain = 0.55;
    clearcoatGain = 0.42;
  } else if (v_matFlag > 1.5 && v_matFlag < 2.5) {
    // Matte rubber cladding / dark chassis
    specPower = 12.0;
    specGain = 0.05;
    clearcoatGain = 0.02;
  } else if (v_matFlag > 3.5 && v_matFlag < 4.5) {
    // LED brake / tail lamp cluster
    float brakeBoost = 0.65 + u_brakeGlow * 0.95;
    vec3 brakeRgb = clamp(v_color.rgb * (0.85 + brakeBoost) + vec3(0.32 * u_brakeGlow, 0.02, 0.02), 0.0, 1.0);
    outColor = vec4(brakeRgb, v_color.a);
    return;
  } else if (v_matFlag > 4.5 && v_matFlag < 5.5) {
    // Headlights / amber beacons / soft forward road beam cone
    vec3 glowRgb = clamp(v_color.rgb * (0.9 + v_emissive * 0.65), 0.0, 1.0);
    outColor = vec4(glowRgb, v_color.a);
    return;
  }

  float spec = pow(max(abs(dot(n, halfVec)), 0.0), specPower) * specGain;
  float diffuse = clamp(0.42 + keyLight * 0.68 + backFill + skyFill, 0.0, 1.42) * aoFactor;
  vec3 skyTint = vec3(0.76, 0.88, 0.96);
  vec3 litRgb = clamp(
    v_color.rgb * diffuse + vec3(0.98, 0.99, 1.0) * spec + skyTint * (fresnel * clearcoatGain),
    0.0,
    1.0
  );
  outColor = vec4(litRgb, v_color.a);
}
`

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader {
  const shader = gl.createShader(type)
  if (!shader) {
    throw new Error('Failed to create WebGL shader handle.')
  }
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) ?? 'Unknown GLSL compile error'
    gl.deleteShader(shader)
    throw new Error(info)
  }
  return shader
}

/**
 * Multiplies MapLibre Float64 projection matrix by rolled & headed Float64 local model
 * matrix into a reusable Float32Array(16) — zero per-frame allocations + zero zoom jitter.
 */
function writeDoublePrecisionMvp(
  out: Float32Array,
  projMat: ArrayLike<number>,
  mx: number,
  my: number,
  mz: number,
  scale: number,
  cosH: number,
  sinH: number,
  cosRoll: number,
  sinRoll: number,
): void {
  const c0x = cosH * cosRoll * scale
  const c0y = sinH * cosRoll * scale
  const c0z = -sinRoll * scale

  const c1x = sinH * scale
  const c1y = -cosH * scale

  const c2x = cosH * sinRoll * scale
  const c2y = sinH * sinRoll * scale
  const c2z = cosRoll * scale

  for (let row = 0; row < 4; row += 1) {
    out[row] =
      projMat[row]! * c0x + projMat[4 + row]! * c0y + projMat[8 + row]! * c0z
    out[4 + row] = projMat[row]! * c1x + projMat[4 + row]! * c1y
    out[8 + row] =
      projMat[row]! * c2x + projMat[4 + row]! * c2y + projMat[8 + row]! * c2z
    out[12 + row] =
      projMat[row]! * mx +
      projMat[4 + row]! * my +
      projMat[8 + row]! * mz +
      projMat[12 + row]!
  }
}

/**
 * Scales the 3D vehicle proportionally across the entire zoom span:
 * bold legibility on regional highway overviews (z10..16), tapering smoothly toward
 * authentic real-world lane proportions (1.05x) when zoomed close up (z18..21.5).
 */
function computeAdaptiveScaleMultiplier(
  zoom: number,
  userScaleMultiplier: number,
): number {
  const clampedScale = Math.max(0.6, Math.min(2.6, userScaleMultiplier))
  const zoomBase =
    zoom >= 17.0
      ? Math.max(1.05, 2.85 * Math.pow(0.76, zoom - 17.0))
      : Math.min(320, 2.85 * Math.pow(1.74, 17.0 - zoom))
  return zoomBase * clampedScale
}

export function Vehicle3DLayer({
  mapRef,
  isStyleReady,
  styleRevision,
  poseRef,
}: Vehicle3DLayerProps) {
  useEffect(() => {
    const map = mapRef.current
    if (!map || !isStyleReady) {
      return
    }

    let program: WebGLProgram | null = null
    let vao: WebGLVertexArrayObject | null = null
    const gpuMeshes = new Map<SupportedRouteVehicle, CompiledGpuMesh>()
    const mvpScratch = new Float32Array(16)
    let wheelAngleRad = 0
    let lastFrameTimeMs = performance.now()

    let aPosLoc = -1
    let aNormalLoc = -1
    let aColorLoc = -1
    let aEmissiveLoc = -1
    let aMatFlagLoc = -1
    let aAxleYZLoc = -1

    let uMvpLoc: WebGLUniformLocation | null = null
    let uCosLoc: WebGLUniformLocation | null = null
    let uSinLoc: WebGLUniformLocation | null = null
    let uCosRollLoc: WebGLUniformLocation | null = null
    let uSinRollLoc: WebGLUniformLocation | null = null
    let uCosPitchLoc: WebGLUniformLocation | null = null
    let uSinPitchLoc: WebGLUniformLocation | null = null
    let uWheelAngleLoc: WebGLUniformLocation | null = null
    let uViewDirLoc: WebGLUniformLocation | null = null
    let uBrakeGlowLoc: WebGLUniformLocation | null = null

    const uploadVehicleMesh = (
      gl: WebGL2RenderingContext,
      kind: SupportedRouteVehicle,
    ): CompiledGpuMesh | null => {
      const meshData = getVehicleMeshData(kind)
      const buffer = gl.createBuffer()
      if (!buffer) return null
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.bufferData(gl.ARRAY_BUFFER, meshData.vertices, gl.STATIC_DRAW)
      const entry = { buffer, vertexCount: meshData.vertexCount }
      gpuMeshes.set(kind, entry)
      return entry
    }

    const customLayer: CustomLayerInterface = {
      id: VEHICLE_3D_LAYER_ID,
      type: 'custom',
      renderingMode: '3d',

      onAdd(_mapInstance, gl) {
        const gl2 = gl as WebGL2RenderingContext
        const vs = compileShader(gl2, gl2.VERTEX_SHADER, VERTEX_SHADER_SRC)
        const fs = compileShader(gl2, gl2.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC)

        program = gl2.createProgram()
        if (!program) {
          gl2.deleteShader(vs)
          gl2.deleteShader(fs)
          return
        }
        gl2.attachShader(program, vs)
        gl2.attachShader(program, fs)
        gl2.linkProgram(program)
        gl2.deleteShader(vs)
        gl2.deleteShader(fs)

        if (!gl2.getProgramParameter(program, gl2.LINK_STATUS)) {
          gl2.deleteProgram(program)
          program = null
          return
        }

        aPosLoc = gl2.getAttribLocation(program, 'a_pos')
        aNormalLoc = gl2.getAttribLocation(program, 'a_normal')
        aColorLoc = gl2.getAttribLocation(program, 'a_color')
        aEmissiveLoc = gl2.getAttribLocation(program, 'a_emissive')
        aMatFlagLoc = gl2.getAttribLocation(program, 'a_matFlag')
        aAxleYZLoc = gl2.getAttribLocation(program, 'a_axleYZ')

        uMvpLoc = gl2.getUniformLocation(program, 'u_mvpMatrix')
        uCosLoc = gl2.getUniformLocation(program, 'u_cosHeading')
        uSinLoc = gl2.getUniformLocation(program, 'u_sinHeading')
        uCosRollLoc = gl2.getUniformLocation(program, 'u_cosRoll')
        uSinRollLoc = gl2.getUniformLocation(program, 'u_sinRoll')
        uCosPitchLoc = gl2.getUniformLocation(program, 'u_cosPitch')
        uSinPitchLoc = gl2.getUniformLocation(program, 'u_sinPitch')
        uWheelAngleLoc = gl2.getUniformLocation(program, 'u_wheelAngleRad')
        uViewDirLoc = gl2.getUniformLocation(program, 'u_viewDir')
        uBrakeGlowLoc = gl2.getUniformLocation(program, 'u_brakeGlow')

        vao = gl2.createVertexArray()
        for (const kind of [
          'car',
          'motorcycle',
          'bicycle',
          'truck',
        ] as const) {
          uploadVehicleMesh(gl2, kind)
        }
      },

      render(gl, options: CustomRenderMethodInput) {
        const pose = poseRef.current
        if (!pose || !pose.visible || !program || !uMvpLoc) {
          return
        }

        const nowMs = performance.now()
        const dtSec = Math.min(0.1, Math.max(0.001, (nowMs - lastFrameTimeMs) / 1000))
        lastFrameTimeMs = nowMs

        if (pose.isMoving && pose.speedKmh > 0.4) {
          const speedMps = pose.speedKmh / 3.6
          const wheelR = pose.vehicleType === 'truck' ? 0.48 : 0.36
          wheelAngleRad = (wheelAngleRad + (speedMps / wheelR) * dtSec * 0.55) % (Math.PI * 200)
        }

        const gl2 = gl as WebGL2RenderingContext
        const mesh =
          gpuMeshes.get(pose.vehicleType) ?? uploadVehicleMesh(gl2, pose.vehicleType)
        if (!mesh) return

        const terrainAlt =
          typeof map.queryTerrainElevation === 'function'
            ? (map.queryTerrainElevation([pose.longitude, pose.latitude]) ?? 0)
            : 0

        const merc = MercatorCoordinate.fromLngLat(
          [pose.longitude, pose.latitude],
          terrainAlt,
        )

        const zoom = map.getZoom()
        const scale =
          merc.meterInMercatorCoordinateUnits() *
          computeAdaptiveScaleMultiplier(zoom, pose.sizeScale)

        // Subtle asphalt suspension compliance proportional to speed
        const speedNorm = Math.min(1, pose.speedKmh / 65)
        const bounceMeters = pose.isMoving
          ? (0.016 + speedNorm * 0.022) * Math.sin(nowMs * 0.015)
          : 0
        const mz = merc.z + bounceMeters * merc.meterInMercatorCoordinateUnits()

        const hRad = (pose.bearingDeg * Math.PI) / 180
        const cosH = Math.cos(hRad)
        const sinH = Math.sin(hRad)

        const rRad = (pose.rollDeg * Math.PI) / 180
        const cosRoll = Math.cos(rRad)
        const sinRoll = Math.sin(rRad)

        const pRad = ((pose.pitchDeg ?? 0) * Math.PI) / 180
        const cosPitch = Math.cos(pRad)
        const sinPitch = Math.sin(pRad)

        writeDoublePrecisionMvp(
          mvpScratch,
          options.defaultProjectionData.mainMatrix,
          merc.x,
          merc.y,
          mz,
          scale,
          cosH,
          sinH,
          cosRoll,
          sinRoll,
        )

        gl2.useProgram(program)
        if (vao) {
          gl2.bindVertexArray(vao)
        }
        gl2.bindBuffer(gl2.ARRAY_BUFFER, mesh.buffer)

        gl2.enableVertexAttribArray(aPosLoc)
        gl2.vertexAttribPointer(aPosLoc, 3, gl2.FLOAT, false, STRIDE_BYTES, 0)
        gl2.enableVertexAttribArray(aNormalLoc)
        gl2.vertexAttribPointer(aNormalLoc, 3, gl2.FLOAT, false, STRIDE_BYTES, 3 * BYTES_PER_FLOAT)
        gl2.enableVertexAttribArray(aColorLoc)
        gl2.vertexAttribPointer(aColorLoc, 4, gl2.FLOAT, false, STRIDE_BYTES, 6 * BYTES_PER_FLOAT)
        gl2.enableVertexAttribArray(aEmissiveLoc)
        gl2.vertexAttribPointer(aEmissiveLoc, 1, gl2.FLOAT, false, STRIDE_BYTES, 10 * BYTES_PER_FLOAT)
        if (aMatFlagLoc >= 0) {
          gl2.enableVertexAttribArray(aMatFlagLoc)
          gl2.vertexAttribPointer(aMatFlagLoc, 1, gl2.FLOAT, false, STRIDE_BYTES, 11 * BYTES_PER_FLOAT)
        }
        if (aAxleYZLoc >= 0) {
          gl2.enableVertexAttribArray(aAxleYZLoc)
          gl2.vertexAttribPointer(aAxleYZLoc, 2, gl2.FLOAT, false, STRIDE_BYTES, 12 * BYTES_PER_FLOAT)
        }

        gl2.uniformMatrix4fv(uMvpLoc, false, mvpScratch)
        gl2.uniform1f(uCosLoc, cosH)
        gl2.uniform1f(uSinLoc, sinH)
        gl2.uniform1f(uCosRollLoc, cosRoll)
        gl2.uniform1f(uSinRollLoc, sinRoll)
        if (uCosPitchLoc) gl2.uniform1f(uCosPitchLoc, cosPitch)
        if (uSinPitchLoc) gl2.uniform1f(uSinPitchLoc, sinPitch)
        if (uWheelAngleLoc) gl2.uniform1f(uWheelAngleLoc, wheelAngleRad)
        if (uBrakeGlowLoc) {
          const fallbackBrake = !pose.isMoving ? 0.65 : 0.08
          gl2.uniform1f(uBrakeGlowLoc, pose.brakeIntensity ?? fallbackBrake)
        }

        if (uViewDirLoc) {
          const camBearingRad = (map.getBearing() * Math.PI) / 180
          const camPitchRad = (Math.min(85, map.getPitch()) * Math.PI) / 180
          gl2.uniform3f(
            uViewDirLoc,
            -Math.sin(camBearingRad) * Math.sin(camPitchRad),
            -Math.cos(camBearingRad) * Math.sin(camPitchRad),
            Math.max(0.2, Math.cos(camPitchRad)),
          )
        }

        gl2.enable(gl2.DEPTH_TEST)
        gl2.depthFunc(gl2.LEQUAL)
        gl2.depthMask(true)
        gl2.disable(gl2.CULL_FACE)
        gl2.enable(gl2.BLEND)
        gl2.blendFuncSeparate(
          gl2.SRC_ALPHA,
          gl2.ONE_MINUS_SRC_ALPHA,
          gl2.ONE,
          gl2.ONE_MINUS_SRC_ALPHA,
        )

        gl2.drawArrays(gl2.TRIANGLES, 0, mesh.vertexCount)

        if (vao) {
          gl2.bindVertexArray(null)
        }
        gl2.bindBuffer(gl2.ARRAY_BUFFER, null)

        if (pose.isMoving) {
          map.triggerRepaint()
        }
      },

      onRemove(_mapInstance, gl) {
        const gl2 = gl as WebGL2RenderingContext
        for (const m of gpuMeshes.values()) {
          gl2.deleteBuffer(m.buffer)
        }
        gpuMeshes.clear()
        if (vao) {
          gl2.deleteVertexArray(vao)
          vao = null
        }
        if (program) {
          gl2.deleteProgram(program)
          program = null
        }
      },
    }

    try {
      if (map.getLayer(VEHICLE_3D_LAYER_ID)) {
        map.removeLayer(VEHICLE_3D_LAYER_ID)
      }
      map.addLayer(customLayer)
      map.triggerRepaint()
    } catch {
      // Ignore transient style teardown errors
    }

    return () => {
      try {
        if (map.getStyle() && map.getLayer(VEHICLE_3D_LAYER_ID)) {
          map.removeLayer(VEHICLE_3D_LAYER_ID)
        }
      } catch {
        // Map already destroyed
      }
    }
  }, [isStyleReady, mapRef, poseRef, styleRevision])

  return null
}
