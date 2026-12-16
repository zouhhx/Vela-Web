import type { AccelVoiceCue } from '../domain/accel/accelMilestoneTracker';

export interface AccelVoiceOption {
  readonly id: string;
  readonly label: string;
  readonly filePrefix: string;
}

/**
 * 1:1 port of Android AccelVoiceAssets + VoiceConfig MiMo preset voices.
 * Default strictly for 0-100 callouts is "冰糖" (bingtang).
 */
export const ACCEL_VOICE_OPTIONS: readonly AccelVoiceOption[] = [
  { id: 'mimo_default', label: '默认', filePrefix: 'default' },
  { id: '冰糖', label: '冰糖', filePrefix: 'bingtang' },
  { id: '茉莉', label: '茉莉', filePrefix: 'moli' },
  { id: '苏打', label: '苏打', filePrefix: 'suda' },
  { id: '白桦', label: '白桦', filePrefix: 'baihua' },
];

export const DEFAULT_ACCEL_VOICE = '冰糖';

export function normalizeAccelVoice(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim();
  const found = ACCEL_VOICE_OPTIONS.find((v) => v.id === trimmed);
  return found ? found.id : DEFAULT_ACCEL_VOICE;
}

export function resolveAccelAudioUrls(voiceId: string | null | undefined): {
  url60: string;
  url100: string;
} {
  const normalized = normalizeAccelVoice(voiceId);
  const option = ACCEL_VOICE_OPTIONS.find((v) => v.id === normalized) ?? ACCEL_VOICE_OPTIONS[1];
  return {
    url60: `/audio/accel_${option.filePrefix}_60.wav`,
    url100: `/audio/accel_${option.filePrefix}_100.wav`,
  };
}

type WebkitWindow = Window & { webkitAudioContext?: typeof AudioContext };

/**
 * Low-latency offline Web Audio API player for pre-baked MiMo "60" and "100" WAV clips.
 * Silently unlocks AudioContext on the first user gesture (iOS Safari requirement).
 */
export class AccelVoicePlayer {
  private ctx: AudioContext | null = null;
  private readonly bufferCache = new Map<string, AudioBuffer>();
  private readonly inflight = new Map<string, Promise<AudioBuffer | null>>();
  private currentVoice: string = DEFAULT_ACCEL_VOICE;
  private activeSource: AudioBufferSourceNode | null = null;
  private unlockBound = false;
  private primedSilent = false;

  private readonly handleFirstGesture = () => {
    this.unlock();
  };

  attachAutoUnlock(): void {
    if (this.unlockBound || typeof window === 'undefined') return;
    this.unlockBound = true;
    window.addEventListener('pointerdown', this.handleFirstGesture, { passive: true });
    window.addEventListener('touchend', this.handleFirstGesture, { passive: true });
    window.addEventListener('click', this.handleFirstGesture, { passive: true });
  }

  detachAutoUnlock(): void {
    if (!this.unlockBound || typeof window === 'undefined') return;
    this.unlockBound = false;
    window.removeEventListener('pointerdown', this.handleFirstGesture);
    window.removeEventListener('touchend', this.handleFirstGesture);
    window.removeEventListener('click', this.handleFirstGesture);
  }

  unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    // Play a 1-sample silent buffer once inside a user gesture to reliably unlock WebKit audio.
    if (!this.primedSilent) {
      this.primedSilent = true;
      try {
        const silent = ctx.createBuffer(1, 1, 22050);
        const src = ctx.createBufferSource();
        src.buffer = silent;
        src.connect(ctx.destination);
        src.start(0);
      } catch {
        this.primedSilent = false;
      }
    }
  }

  prepare(voiceId: string | null | undefined = DEFAULT_ACCEL_VOICE): void {
    this.currentVoice = normalizeAccelVoice(voiceId);
    const { url60, url100 } = resolveAccelAudioUrls(this.currentVoice);
    void this.loadBuffer(url60);
    void this.loadBuffer(url100);
  }

  async play(cue: AccelVoiceCue, overrideVoice?: string): Promise<void> {
    const voice = overrideVoice ? normalizeAccelVoice(overrideVoice) : this.currentVoice;
    const { url60, url100 } = resolveAccelAudioUrls(voice);
    const url = cue === 'SPEED_60' ? url60 : url100;

    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        return;
      }
    }
    if (ctx.state !== 'running') return;

    const buf = await this.loadBuffer(url);
    if (!buf) return;

    this.stop();
    try {
      const source = ctx.createBufferSource();
      source.buffer = buf;
      source.connect(ctx.destination);
      source.onended = () => {
        if (this.activeSource === source) this.activeSource = null;
      };
      this.activeSource = source;
      source.start(0);
    } catch {
      // Ignore playback errors
    }
  }

  stop(): void {
    if (this.activeSource) {
      try {
        this.activeSource.stop();
      } catch {
        // Ignore already-stopped source
      }
      this.activeSource = null;
    }
  }

  dispose(): void {
    this.stop();
    this.detachAutoUnlock();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.primedSilent = false;
    this.bufferCache.clear();
    this.inflight.clear();
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof window === 'undefined') return null;
    const Ctor = window.AudioContext || (window as WebkitWindow).webkitAudioContext;
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor();
      return this.ctx;
    } catch {
      return null;
    }
  }

  private async loadBuffer(url: string): Promise<AudioBuffer | null> {
    const cached = this.bufferCache.get(url);
    if (cached) return cached;

    const pending = this.inflight.get(url);
    if (pending) return pending;

    const ctx = this.ensureContext();
    if (!ctx) return null;

    const task = fetch(url)
      .then((resp) => {
        if (!resp.ok) return null;
        return resp.arrayBuffer();
      })
      .then((ab) => {
        if (!ab) return null;
        return ctx.decodeAudioData(ab.slice(0));
      })
      .then((decoded) => {
        if (decoded) this.bufferCache.set(url, decoded);
        return decoded;
      })
      .catch(() => null)
      .finally(() => {
        this.inflight.delete(url);
      });

    this.inflight.set(url, task);
    return task;
  }
}
