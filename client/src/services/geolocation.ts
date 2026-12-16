import { LocationStatusTracker } from '../domain/locationQuality';
import {
  type GpsSample,
  type LocationStatus,
  createEmptyGpsSample,
  createEmptyLocationStatus,
} from '../domain/models';

export type GeolocationPermissionState = 'prompt' | 'granted' | 'denied' | 'unsupported';

export interface GeolocationSnapshot {
  sample: GpsSample;
  status: LocationStatus;
  permission: GeolocationPermissionState;
}

type Listener = (snapshot: GeolocationSnapshot) => void;

const STATUS_TICK_MS = 500;
const FAST_SEED_MAX_AGE_MS = 120_000;
const FAST_SEED_TIMEOUT_MS = 4_000;

/**
 * Browser Geolocation adapter with 2.5 s anti-flicker hold, <=120 s fast cached seed
 * for instant map centering (aligned with Velora-AMap MultiSourceLocationSource),
 * and visibilitychange lifecycle recovery.
 */
export class GeolocationService {
  private readonly tracker = new LocationStatusTracker();
  private readonly listeners = new Set<Listener>();

  private watchId: number | null = null;
  private tickTimer: number | null = null;
  private latestSample: GpsSample = createEmptyGpsSample();
  private latestStatus: LocationStatus = createEmptyLocationStatus();
  private permission: GeolocationPermissionState = 'prompt';
  private started = false;
  private hasLiveFix = false;
  private onResumeCallback: (() => void) | null = null;

  private readonly onVisibilityChange = () => {
    if (!this.started) return;
    if (document.visibilityState === 'visible') {
      // Restart watchPosition after background suspension on iOS Safari and clear stale hold.
      this.hasLiveFix = false;
      this.tracker.reset();
      this.latestSample = createEmptyGpsSample();
      this.latestStatus = createEmptyLocationStatus();
      this.emit();
      this.onResumeCallback?.();
      this.restartWatch();
    }
  };

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): GeolocationSnapshot {
    return {
      sample: this.latestSample,
      status: this.latestStatus,
      permission: this.permission,
    };
  }

  start(onForegroundResume?: () => void): void {
    this.onResumeCallback = onForegroundResume ?? null;
    if (this.started) return;
    this.started = true;

    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      this.permission = 'unsupported';
      this.emit();
      return;
    }

    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.startWatch();
    this.tickTimer = window.setInterval(() => this.tickStatus(), STATUS_TICK_MS);
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    this.hasLiveFix = false;
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.clearWatch();
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.tracker.reset();
    this.latestSample = createEmptyGpsSample();
    this.latestStatus = createEmptyLocationStatus();
    this.emit();
  }

  requestRetry(): void {
    if (!this.started) return;
    this.restartWatch();
  }

  private restartWatch(): void {
    this.clearWatch();
    this.startWatch();
  }

  private startWatch(): void {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    this.requestFastSeed();
    try {
      this.watchId = navigator.geolocation.watchPosition(
        (pos) => this.handlePosition(pos),
        (err) => this.handleError(err),
        {
          enableHighAccuracy: true,
          maximumAge: 0,
          timeout: 15_000,
        },
      );
    } catch {
      this.permission = 'unsupported';
      this.emit();
    }
  }

  /**
   * Parallel <=120s low-accuracy seed request so the corner map can render immediately
   * at the real city/neighborhood without waiting for cold-start GNSS lock.
   * Marked `isCachedSeed: true` with speed/bearing stripped so it NEVER feeds speedometer,
   * cruise API, overspeed alerting, or 0-100 acceleration.
   */
  private requestFastSeed(): void {
    if (typeof navigator === 'undefined' || !navigator.geolocation?.getCurrentPosition) return;
    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => this.handleFastSeed(pos),
        () => {
          // Ignore seed failure; high-accuracy watchPosition remains primary
        },
        {
          enableHighAccuracy: false,
          maximumAge: FAST_SEED_MAX_AGE_MS,
          timeout: FAST_SEED_TIMEOUT_MS,
        },
      );
    } catch {
      // Ignore unsupported getCurrentPosition errors
    }
  }

  private handleFastSeed(pos: GeolocationPosition): void {
    if (!this.started || this.hasLiveFix) return;
    const c = pos.coords;
    const nowElapsed = performance.now();
    const nowWall = Date.now();
    const rawTimestamp = pos.timestamp;
    const timestampMs =
      Number.isFinite(rawTimestamp) &&
      rawTimestamp > 0 &&
      Math.abs(nowWall - rawTimestamp) <= 86_400_000
        ? rawTimestamp
        : nowWall;
    if (nowWall - timestampMs > FAST_SEED_MAX_AGE_MS) return;

    const hasAccuracy = Number.isFinite(c.accuracy) && c.accuracy > 0;
    const seedSample: GpsSample = {
      latitude: c.latitude,
      longitude: c.longitude,
      speedMps: 0,
      bearingDeg: 0,
      accuracyM: hasAccuracy ? c.accuracy : 0,
      timestampMs,
      elapsedMs: nowElapsed,
      hasFix: true,
      hasAccuracy,
      hasSpeed: false,
      hasBearing: false,
      source: 'UNKNOWN',
      isMock: false,
      isCachedSeed: true,
    };
    const status = this.tracker.evaluate(seedSample, nowElapsed, nowWall);
    if (!status.hasPosition) return;
    this.permission = 'granted';
    this.latestSample = seedSample;
    this.latestStatus = status;
    this.emit();
  }

  private clearWatch(): void {
    if (this.watchId !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(this.watchId);
      this.watchId = null;
    }
  }

  private handlePosition(pos: GeolocationPosition): void {
    const c = pos.coords;
    const nowElapsed = performance.now();
    const nowWall = Date.now();
    const rawSpeed = c.speed;
    const hasSpeed = rawSpeed !== null && Number.isFinite(rawSpeed) && rawSpeed >= 0;
    const rawHeading = c.heading;
    const hasBearing = rawHeading !== null && Number.isFinite(rawHeading) && rawHeading >= 0;
    const hasAccuracy = Number.isFinite(c.accuracy) && c.accuracy > 0;

    const rawTimestamp = pos.timestamp;
    const timestampMs =
      Number.isFinite(rawTimestamp) &&
      rawTimestamp > 0 &&
      Math.abs(nowWall - rawTimestamp) <= 86_400_000
        ? rawTimestamp
        : nowWall;

    this.hasLiveFix = true;
    this.permission = 'granted';
    this.latestSample = {
      latitude: c.latitude,
      longitude: c.longitude,
      speedMps: hasSpeed ? rawSpeed : 0,
      bearingDeg: hasBearing ? rawHeading : 0,
      accuracyM: hasAccuracy ? c.accuracy : 0,
      timestampMs,
      elapsedMs: nowElapsed,
      hasFix: true,
      hasAccuracy,
      hasSpeed,
      hasBearing,
      source: 'UNKNOWN',
      isMock: false,
      isCachedSeed: false,
    };
    this.latestStatus = this.tracker.evaluate(this.latestSample, nowElapsed, nowWall);
    this.emit();
  }

  private handleError(err: GeolocationPositionError): void {
    if (err.code === err.PERMISSION_DENIED) {
      this.hasLiveFix = false;
      this.permission = 'denied';
      this.clearWatch();
      this.tracker.reset();
      this.latestSample = createEmptyGpsSample();
      this.latestStatus = createEmptyLocationStatus();
      this.emit();
    }
  }

  private tickStatus(): void {
    const nowElapsed = performance.now();
    const nowWall = Date.now();
    const next = this.tracker.evaluate(this.latestSample, nowElapsed, nowWall);
    const prev = this.latestStatus;
    const expiredPosition = !next.hasPosition && this.latestSample.hasFix;
    if (expiredPosition) {
      this.latestSample = createEmptyGpsSample();
    }
    if (
      expiredPosition ||
      next.tier !== prev.tier ||
      next.hasPosition !== prev.hasPosition ||
      next.cruiseData !== prev.cruiseData ||
      next.speed !== prev.speed ||
      next.accuracyM !== prev.accuracyM
    ) {
      this.latestStatus = next;
      this.emit();
    }
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }
}
