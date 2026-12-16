import type { TurnGuidanceSnapshot } from '../utils/turnNavigation'
import { vehicleAudioEngine } from './vehicleAudioEngine'

export function isVoiceGuidanceSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window
}

function spaceMultiDigitCode(code: string): string {
  // Read long codes like "353I" digit-by-digit ("3 5 3 I"), keep 1-2 digit highway numbers natural
  return code.length >= 3 || /[A-Za-z]/.test(code)
    ? code.split('').join(' ')
    : code
}

export function formatIndianEnglishSpeech(rawText: string): string {
  let text = rawText.trim()
  if (!text) return ''

  // Strip parenthetical redundant codes like "(ME-2)" after expanding inline or read them cleanly
  text = text
    .replace(/\bME[-\s]?(\d+[A-Za-z]?)\b/gi, (_, num: string) =>
      `Maharashtra Expressway ${spaceMultiDigitCode(num)}`,
    )
    .replace(/\bNH[-\s]?(\d+[A-Za-z]?)\b/gi, (_, num: string) =>
      `National Highway ${spaceMultiDigitCode(num)}`,
    )
    .replace(/\bSH[-\s]?(\d+[A-Za-z]?)\b/gi, (_, num: string) =>
      `State Highway ${spaceMultiDigitCode(num)}`,
    )
    .replace(/\bMDR[-\s]?(\d+[A-Za-z]?)\b/gi, (_, num: string) =>
      `Major District Road ${spaceMultiDigitCode(num)}`,
    )
    .replace(/\bORR\b/g, 'Outer Ring Road')
    .replace(/\bOpp\.?\b/gi, 'Opposite')
    .replace(/\bNr\.?\b/gi, 'Near')
    .replace(/\bDr\.?\b/g, 'Doctor')
    .replace(/\bSt\.?\b/g, 'Street')
    .replace(/\bRd\.?\b/g, 'Road')
    .replace(/\bHwy\.?\b/gi, 'Highway')
    .replace(/\bkm\b/gi, 'kilometres')
    .replace(/(\d+)\s*m\b/g, '$1 metres')

  // Phonetic Indian road-name hints so speech engines articulate Hindi/Marathi roots naturally
  text = text
    .replace(/\bSamruddhi\b/gi, 'Sam-ruddhi')
    .replace(/\bMahamarg\b/gi, 'Mahaa-maarg')
    .replace(/\bMarg\b/gi, 'Maarg')
    .replace(/\bChowk\b|\bChouk\b/gi, 'Chauk')
    .replace(/\bNagar\b/gi, 'Nug-gar')
    .replace(/\bPhata\b/gi, 'Phaa-taa')
    .replace(/\bVihar\b/gi, 'Vi-haar')
    .replace(/\bPeth\b/gi, 'Payth')
    .replace(/\bGhat\b/gi, 'Ghaat')
    .replace(/\s*\(([^)]+)\)\s*/g, ', $1, ')
    .replace(/\s{2,}/g, ' ')
    .replace(/,\s*,/g, ',')
    .trim()

  return text
}

function formatSpeechDistance(meters: number): string {
  if (meters >= 1000) {
    const km = (meters / 1000).toFixed(1)
    return `${km} kilometres`
  }
  const rounded = Math.max(50, Math.round(meters / 50) * 50)
  return `${rounded} metres`
}

const INDIAN_VOICE_NAME_PATTERN =
  /india|rishi|veena|sangeeta|isha|lekha|neerja|prabhat|heera|ravi|kavya|ananya|aditi/i

function scoreIndianVoice(voice: SpeechSynthesisVoice): number {
  const normLang = voice.lang.replace('_', '-').toLowerCase()
  const name = voice.name.toLowerCase()
  let score = 0

  if (normLang === 'en-in') score += 120
  else if (normLang.startsWith('en-in')) score += 105
  else if (normLang === 'hi-in') score += 35
  else if (normLang.startsWith('en-gb') || normLang.startsWith('en-au')) score += 45
  else if (normLang.startsWith('en')) score += 15

  if (INDIAN_VOICE_NAME_PATTERN.test(name)) score += 75
  if (/google/.test(name) && /india|en-in/i.test(`${name} ${normLang}`)) score += 25
  if (/enhanced|premium|natural/.test(name)) score += 12

  return score
}

function selectPreferredVoice(): SpeechSynthesisVoice | null {
  if (!isVoiceGuidanceSupported()) return null
  const voices = window.speechSynthesis.getVoices()
  if (!voices.length) return null

  const ranked = [...voices]
    .filter((v) => /^(en|hi)/i.test(v.lang))
    .sort((a, b) => scoreIndianVoice(b) - scoreIndianVoice(a))

  return ranked[0] ?? voices[0] ?? null
}

class VoiceNavigationService {
  private lastSpokenText = ''
  private lastSpokenAtMs = 0
  private cachedVoice: SpeechSynthesisVoice | null = null
  private listenerAttached = false

  public primeVoices(): void {
    if (!isVoiceGuidanceSupported()) return
    this.cachedVoice = selectPreferredVoice()
    if (!this.listenerAttached) {
      this.listenerAttached = true
      try {
        window.speechSynthesis.addEventListener('voiceschanged', () => {
          this.cachedVoice = selectPreferredVoice()
        })
      } catch {
        // Older browsers might not support addEventListener on speechSynthesis
      }
    }
  }

  public stop(): void {
    if (!isVoiceGuidanceSupported()) return
    try {
      window.speechSynthesis.cancel()
    } catch {
      // Ignore synthesis cancel errors
    }
  }

  public speak(
    rawMessage: string,
    options: { interrupt?: boolean; rate?: number } = {},
  ): void {
    if (!isVoiceGuidanceSupported()) return
    const clean = formatIndianEnglishSpeech(rawMessage)
    if (!clean) return

    const nowMs = Date.now()
    if (
      !options.interrupt &&
      clean === this.lastSpokenText &&
      nowMs - this.lastSpokenAtMs < 6000
    ) {
      return
    }

    try {
      if (options.interrupt) {
        window.speechSynthesis.cancel()
      }
      const utterance = new SpeechSynthesisUtterance(clean)
      const voice = this.cachedVoice ?? selectPreferredVoice()
      if (voice) {
        this.cachedVoice = voice
        utterance.voice = voice
        utterance.lang = voice.lang.replace('_', '-')
      } else {
        utterance.lang = 'en-IN'
      }
      // Natural composed Indian English cadence
      utterance.rate = options.rate ?? 0.94
      utterance.pitch = 1.02
      utterance.volume = 0.98

      utterance.onstart = () => {
        vehicleAudioEngine.duckForVoice(3600)
      }

      this.lastSpokenText = clean
      this.lastSpokenAtMs = nowMs
      vehicleAudioEngine.duckForVoice(3200)
      window.speechSynthesis.speak(utterance)
    } catch {
      // Never allow voice synthesis errors to interrupt navigation
    }
  }
}

export const voiceNavigationService = new VoiceNavigationService()

export class TurnAnnouncementTracker {
  private sessionKey = ''
  private announcedHeadsUp = new Set<number>()
  private announcedImmediate = new Set<number>()
  private announcedArrival = false
  private lastOffRouteSpokenMs = 0

  public reset(sessionKey = ''): void {
    this.sessionKey = sessionKey
    this.announcedHeadsUp.clear()
    this.announcedImmediate.clear()
    this.announcedArrival = false
    this.lastOffRouteSpokenMs = 0
  }

  public evaluate(
    sessionKey: string,
    guidance: TurnGuidanceSnapshot,
    enabled: boolean,
    isLiveMode: boolean,
  ): void {
    if (!enabled) return
    if (sessionKey !== this.sessionKey) {
      this.reset(sessionKey)
      if (!guidance.hasArrived) {
        const distPrefix =
          guidance.distanceToManeuverMeters > 120
            ? `Go straight for ${formatSpeechDistance(guidance.distanceToManeuverMeters)}, then `
            : ''
        voiceNavigationService.speak(`${distPrefix}${guidance.currentStep.text}`, {
          interrupt: true,
        })
        this.announcedHeadsUp.add(guidance.currentStep.index)
        return
      }
    }

    if (guidance.hasArrived) {
      if (!this.announcedArrival) {
        this.announcedArrival = true
        voiceNavigationService.speak(guidance.currentStep.text, { interrupt: true })
      }
      return
    }

    if (isLiveMode && guidance.offRouteMeters !== null && guidance.offRouteMeters > 135) {
      const nowMs = Date.now()
      if (nowMs - this.lastOffRouteSpokenMs > 16000) {
        this.lastOffRouteSpokenMs = nowMs
        voiceNavigationService.speak('Off route. Please rejoin the highlighted road.', {
          interrupt: true,
        })
      }
      return
    }

    const idx = guidance.currentStep.index
    const dist = guidance.distanceToManeuverMeters

    if (dist <= 95 && !this.announcedImmediate.has(idx)) {
      this.announcedImmediate.add(idx)
      this.announcedHeadsUp.add(idx)
      voiceNavigationService.speak(`Now, ${guidance.currentStep.text}`, { interrupt: false })
      return
    }

    if (dist <= 480 && dist > 140 && !this.announcedHeadsUp.has(idx)) {
      this.announcedHeadsUp.add(idx)
      voiceNavigationService.speak(
        `After ${formatSpeechDistance(dist)}, ${guidance.currentStep.text}`,
        { interrupt: false },
      )
    }
  }
}
