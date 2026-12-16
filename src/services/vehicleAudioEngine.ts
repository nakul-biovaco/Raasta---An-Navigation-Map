import type { SupportedRouteVehicle } from '../hooks/useRouteCalculation'

interface EngineAudioParams {
  active: boolean
  vehicleType: SupportedRouteVehicle
  speedKmh: number
  speedMultiplier: number
  muted: boolean
  ducked?: boolean
}

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as {
    AudioContext?: typeof AudioContext
    webkitAudioContext?: typeof AudioContext
  }
  return w.AudioContext ?? w.webkitAudioContext ?? null
}

/**
 * Procedural Web Audio synthesizer for 3D vehicle road-preview feedback.
 * Generates speed-responsive engine harmonics & road breeze without external audio assets.
 */
class VehicleAudioEngine {
  private ctx: AudioContext | null = null
  private masterGain: GainNode | null = null
  private engineFilter: BiquadFilterNode | null = null
  private oscPrimary: OscillatorNode | null = null
  private oscHarmonic: OscillatorNode | null = null
  private oscPrimaryGain: GainNode | null = null
  private oscHarmonicGain: GainNode | null = null
  private roadNoiseGain: GainNode | null = null
  private roadFilter: BiquadFilterNode | null = null
  private started = false
  private duckUntilMs = 0

  public unlock(): void {
    const Ctor = getAudioContextCtor()
    if (!Ctor) return

    if (!this.ctx) {
      try {
        const ctx = new Ctor()
        const master = ctx.createGain()
        master.gain.value = 0.0001
        master.connect(ctx.destination)

        const engineFilter = ctx.createBiquadFilter()
        engineFilter.type = 'lowpass'
        engineFilter.frequency.value = 260
        engineFilter.Q.value = 1.6
        engineFilter.connect(master)

        const oscPrimary = ctx.createOscillator()
        oscPrimary.type = 'sawtooth'
        oscPrimary.frequency.value = 54

        const oscPrimaryGain = ctx.createGain()
        oscPrimaryGain.gain.value = 0.45
        oscPrimary.connect(oscPrimaryGain)
        oscPrimaryGain.connect(engineFilter)

        const oscHarmonic = ctx.createOscillator()
        oscHarmonic.type = 'triangle'
        oscHarmonic.frequency.value = 108

        const oscHarmonicGain = ctx.createGain()
        oscHarmonicGain.gain.value = 0.28
        oscHarmonic.connect(oscHarmonicGain)
        oscHarmonicGain.connect(engineFilter)

        // Subtle broadband tyre/wind shimmer
        const noiseLen = ctx.sampleRate * 2
        const noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate)
        const data = noiseBuf.getChannelData(0)
        for (let i = 0; i < noiseLen; i++) {
          data[i] = Math.random() * 2 - 1
        }
        const noiseSrc = ctx.createBufferSource()
        noiseSrc.buffer = noiseBuf
        noiseSrc.loop = true

        const roadFilter = ctx.createBiquadFilter()
        roadFilter.type = 'bandpass'
        roadFilter.frequency.value = 420
        roadFilter.Q.value = 0.85

        const roadNoiseGain = ctx.createGain()
        roadNoiseGain.gain.value = 0.04
        noiseSrc.connect(roadFilter)
        roadFilter.connect(roadNoiseGain)
        roadNoiseGain.connect(master)

        oscPrimary.start()
        oscHarmonic.start()
        noiseSrc.start()

        this.ctx = ctx
        this.masterGain = master
        this.engineFilter = engineFilter
        this.oscPrimary = oscPrimary
        this.oscHarmonic = oscHarmonic
        this.oscPrimaryGain = oscPrimaryGain
        this.oscHarmonicGain = oscHarmonicGain
        this.roadFilter = roadFilter
        this.roadNoiseGain = roadNoiseGain
        this.started = true
      } catch {
        // Ignore blocked Web Audio contexts on locked devices
      }
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {})
    }
  }

  public duckForVoice(durationMs = 2600): void {
    this.duckUntilMs = Math.max(this.duckUntilMs, Date.now() + durationMs)
  }

  public update(params: EngineAudioParams): void {
    if (!params.active || params.muted) {
      this.silence()
      return
    }

    if (!this.started) {
      this.unlock()
    }
    const ctx = this.ctx
    if (
      !ctx ||
      !this.masterGain ||
      !this.engineFilter ||
      !this.oscPrimary ||
      !this.oscHarmonic ||
      !this.oscPrimaryGain ||
      !this.oscHarmonicGain ||
      !this.roadFilter ||
      !this.roadNoiseGain
    ) {
      return
    }

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {})
    }

    const now = ctx.currentTime
    const normSpeed = Math.max(0, Math.min(1.4, params.speedKmh / 95))
    const paceBoost = Math.max(0.8, Math.min(1.32, 0.9 + params.speedMultiplier * 0.14))
    const isDucked = params.ducked || Date.now() < this.duckUntilMs
    const duckFactor = isDucked ? 0.35 : 1

    let baseFreq = 52
    let harmonicRatio = 2.0
    let cutoffHz = 280
    let oscLevel = 0.42
    let harmonicLevel = 0.28
    let roadLevel = 0.035 + normSpeed * 0.05
    let targetMaster = (0.045 + normSpeed * 0.055) * duckFactor

    if (params.vehicleType === 'motorcycle') {
      this.oscPrimary.type = 'sawtooth'
      this.oscHarmonic.type = 'square'
      baseFreq = (58 + normSpeed * 98) * paceBoost
      harmonicRatio = 1.5
      cutoffHz = 360 + normSpeed * 640
      oscLevel = 0.48
      harmonicLevel = 0.22
      targetMaster = (0.05 + normSpeed * 0.065) * duckFactor
    } else if (params.vehicleType === 'truck') {
      this.oscPrimary.type = 'sawtooth'
      this.oscHarmonic.type = 'triangle'
      baseFreq = (31 + normSpeed * 44) * paceBoost
      harmonicRatio = 1.98
      cutoffHz = 180 + normSpeed * 260
      oscLevel = 0.52
      harmonicLevel = 0.34
      targetMaster = (0.055 + normSpeed * 0.055) * duckFactor
    } else if (params.vehicleType === 'bicycle') {
      this.oscPrimary.type = 'triangle'
      this.oscHarmonic.type = 'sine'
      baseFreq = 78 + normSpeed * 60
      harmonicRatio = 2.5
      cutoffHz = 300 + normSpeed * 320
      oscLevel = 0.08
      harmonicLevel = 0.05
      roadLevel = 0.045 + normSpeed * 0.085
      targetMaster = (0.03 + normSpeed * 0.05) * duckFactor
    } else {
      // car
      this.oscPrimary.type = 'sawtooth'
      this.oscHarmonic.type = 'triangle'
      baseFreq = (42 + normSpeed * 66) * paceBoost
      harmonicRatio = 2.0
      cutoffHz = 230 + normSpeed * 440
    }

    this.oscPrimary.frequency.setTargetAtTime(baseFreq, now, 0.08)
    this.oscHarmonic.frequency.setTargetAtTime(baseFreq * harmonicRatio, now, 0.08)
    this.engineFilter.frequency.setTargetAtTime(cutoffHz, now, 0.09)
    this.oscPrimaryGain.gain.setTargetAtTime(oscLevel, now, 0.06)
    this.oscHarmonicGain.gain.setTargetAtTime(harmonicLevel, now, 0.06)
    this.roadFilter.frequency.setTargetAtTime(340 + normSpeed * 580, now, 0.08)
    this.roadNoiseGain.gain.setTargetAtTime(roadLevel, now, 0.08)
    this.masterGain.gain.setTargetAtTime(targetMaster, now, 0.08)
  }

  public silence(): void {
    if (!this.ctx || !this.masterGain) return
    const now = this.ctx.currentTime
    this.masterGain.gain.setTargetAtTime(0.0001, now, 0.08)
  }

  public dispose(): void {
    this.silence()
    if (this.ctx) {
      void this.ctx.close().catch(() => {})
    }
    this.ctx = null
    this.masterGain = null
    this.started = false
  }
}

export const vehicleAudioEngine = new VehicleAudioEngine()

