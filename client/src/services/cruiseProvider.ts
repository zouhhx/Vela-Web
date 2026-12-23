import {
  type BaiduCruiseResponse,
  buildCruisePointList,
  mapBaiduCruiseResponseToRoadData,
} from '../domain/baiduMappers';
import { haversineM, wgs84ToGcj02 } from '../domain/coordUtil';
import {
  CRUISE_LANE_MIN_MOVING_SPEED_MPS,
  CruiseLaneTracker,
} from '../domain/cruiseLaneTracker';
import { CruiseRequestPolicy } from '../domain/cruiseRequestPolicy';
import {
  INTERVAL_COOLDOWN_MS,
  INTERVAL_END_RAW,
  INTERVAL_START_RAW,
  IntervalTracker,
  carryIntervalAcrossRefresh,
} from '../domain/intervalTracker';
import { LocationQuality } from '../domain/locationQuality';
import {
  type CameraInfo,
  type GpsSample,
  type Lane,
  type RoadData,
  type ServiceHealth,
  type ServiceStatus,
  createDefaultServiceStatus,
  createEmptyRoadData,
  isSpeedEnforcement,
} from '../domain/models';
import { PassedCameraTracker, angleDiffDeg } from '../domain/passedCameraTracker';
import { ServiceFailurePolicy } from '../domain/serviceFailurePolicy';

export interface CruiseProviderSnapshot {
  road: RoadData;
  serviceStatus: ServiceStatus;
  serverDefaultAkConfigured: boolean;
}

type Listener = (snapshot: CruiseProviderSnapshot) => void;

const POLL_INTERVAL_MS = 5_000;
export const MAX_CRUISE_TRACK_POINTS = 12;
const TURN_PRUNE_MIN_ANGLE_DEG = 50.0;
const TURN_PRUNE_NEW_ROAD_POINTS = 3;
const TURN_PRUNE_NEW_ROAD_CONSISTENCY_DEG = 35.0;
const CLIENT_FETCH_TIMEOUT_MS = 12_000;
const HEALTH_FETCH_TIMEOUT_MS = 8_000;

/**
 * Aligns with Android v3.2.6 track assembly:
 * - Caps `point_list` to 12 points;
 * - After a turn (>= 50 deg) with >= 3 consistent moving points on the new road,
 *   prunes pre-turn points so Baidu server snaps onto the new road immediately.
 */
export function pruneTrackAfterTurn(track: GpsSample[]): GpsSample[] {
  const capped =
    track.length > MAX_CRUISE_TRACK_POINTS ? track.slice(track.length - MAX_CRUISE_TRACK_POINTS) : track;
  if (capped.length <= TURN_PRUNE_NEW_ROAD_POINTS) return capped;

  const tailStart = capped.length - TURN_PRUNE_NEW_ROAD_POINTS;
  const latest = capped[capped.length - 1];
  if (
    !latest.hasBearing ||
    !latest.hasSpeed ||
    latest.speedMps < CRUISE_LANE_MIN_MOVING_SPEED_MPS
  ) {
    return capped;
  }

  for (let i = tailStart; i < capped.length - 1; i++) {
    const pt = capped[i];
    if (
      !pt.hasBearing ||
      !pt.hasSpeed ||
      pt.speedMps < CRUISE_LANE_MIN_MOVING_SPEED_MPS ||
      angleDiffDeg(pt.bearingDeg, latest.bearingDeg) >= TURN_PRUNE_NEW_ROAD_CONSISTENCY_DEG
    ) {
      return capped;
    }
  }

  for (let i = tailStart - 1; i >= 0; i--) {
    const pt = capped[i];
    if (!pt.hasBearing || !pt.hasSpeed || pt.speedMps < CRUISE_LANE_MIN_MOVING_SPEED_MPS) {
      continue;
    }
    if (angleDiffDeg(pt.bearingDeg, latest.bearingDeg) >= TURN_PRUNE_MIN_ANGLE_DEG) {
      return capped.slice(i + 1);
    }
  }
  return capped;
}

function lanesEqual(a: Lane[], b: Lane[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const da = a[i].directions;
    const db = b[i].directions;
    if (da.length !== db.length) return false;
    for (let j = 0; j < da.length; j++) {
      if (da[j] !== db[j]) return false;
    }
  }
  return true;
}

export interface WebCruiseProviderOptions {
  fetchTimeoutMs?: number;
  healthTimeoutMs?: number;
  pollIntervalMs?: number;
}

/**
 * Web cruise provider backed by the same-origin `/api/cruise/*` proxy.
 * Mirrors Android BaiduCruiseProvider's request policy, local distance updates,
 * PassedCameraTracker eviction, CruiseLaneTracker 1 Hz progression,
 * IntervalTracker state machine, 60 s cooldown, and ServiceFailurePolicy backoff.
 */
export class WebCruiseProvider {
  private readonly requestPolicy = new CruiseRequestPolicy();
  private readonly passedCameraTracker = new PassedCameraTracker();
  private readonly cruiseLaneTracker = new CruiseLaneTracker();
  private readonly listeners = new Set<Listener>();

  private track: GpsSample[] = [];
  private latestGps: GpsSample | null = null;
  private lastGpsAtMs = 0;
  private intervalCooldownUntilMs = 0;
  private pausedUntilMs = 0;
  private road: RoadData = createEmptyRoadData();
  private serviceStatus: ServiceStatus = createDefaultServiceStatus();
  private serverDefaultAkConfigured = false;
  private customServerAk = '';

  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private inflightAbort: AbortController | null = null;
  private runGeneration = 0;
  private dataGeneration = 0;
  private started = false;

  private readonly fetchTimeoutMs: number;
  private readonly healthTimeoutMs: number;
  private readonly pollIntervalMs: number;

  constructor(options: WebCruiseProviderOptions = {}) {
    this.fetchTimeoutMs = options.fetchTimeoutMs ?? CLIENT_FETCH_TIMEOUT_MS;
    this.healthTimeoutMs = options.healthTimeoutMs ?? HEALTH_FETCH_TIMEOUT_MS;
    this.pollIntervalMs = options.pollIntervalMs ?? POLL_INTERVAL_MS;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): CruiseProviderSnapshot {
    return {
      road: this.road,
      serviceStatus: this.serviceStatus,
      serverDefaultAkConfigured: this.serverDefaultAkConfigured,
    };
  }

  setCustomServerAk(ak: string): void {
    const trimmed = ak.trim();
    if (trimmed === this.customServerAk) return;
    this.customServerAk = trimmed;
    this.pausedUntilMs = 0;
    this.resetSession();
    if (this.started) {
      void this.refreshHealth();
    }
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.runGeneration += 1;
    this.pausedUntilMs = 0;
    this.resetSession();
    void this.refreshHealth();
    this.pollTimer = setInterval(() => {
      void this.pollTick();
    }, this.pollIntervalMs);
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    this.runGeneration += 1;
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.cancelInflight();
    this.clearState();
  }

  /** Called on foreground resume or explicit reset: drops stale road snapshot and resets schedule. */
  resetSession(): void {
    this.cancelInflight();
    this.clearState();
  }

  updateLocation(sample: GpsSample): void {
    if (!this.started) return;
    if (!sample.hasFix && sample.latitude === 0 && sample.longitude === 0 && sample.timestampMs === 0) {
      this.resetSession();
      return;
    }
    const nowElapsed = performance.now();
    const nowWall = Date.now();
    if (!LocationQuality.canFeedRoadData(sample, nowElapsed, nowWall)) {
      if (this.isLastFixStale(nowElapsed, nowWall)) {
        this.resetSession();
      }
      return;
    }

    // Deduplicate identical fixes re-emitted by periodic status ticks so point_list stays clean
    const prev = this.latestGps;
    if (
      prev &&
      prev.timestampMs === sample.timestampMs &&
      prev.elapsedMs === sample.elapsedMs &&
      prev.latitude === sample.latitude &&
      prev.longitude === sample.longitude
    ) {
      return;
    }

    this.latestGps = sample;
    this.track = pruneTrackAfterTurn([...this.track, sample]);
    this.updateLocalProgress(sample, nowWall);
    // Trigger immediate first poll once we have a valid fix
    if (!this.road.isValid && this.inflightAbort === null) {
      void this.pollTick();
    }
  }

  async refreshHealth(): Promise<void> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.healthTimeoutMs);
    try {
      const resp = await fetch('/api/health', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as { ok?: boolean; configured?: boolean };
      this.serverDefaultAkConfigured = Boolean(data.configured);
      const hasEffectiveAk = this.customServerAk.length > 0 || this.serverDefaultAkConfigured;
      const nextCruise: ServiceHealth = hasEffectiveAk
        ? this.serviceStatus.cruise === 'UNCONFIGURED'
          ? 'IDLE'
          : this.serviceStatus.cruise
        : 'UNCONFIGURED';
      this.serviceStatus = {
        ...this.serviceStatus,
        cruise: nextCruise,
        horizon: hasEffectiveAk ? this.serviceStatus.horizon : 'UNCONFIGURED',
        lamp: hasEffectiveAk ? this.serviceStatus.lamp : 'UNCONFIGURED',
      };
      this.emit();
    } catch {
      // Ignore health check errors when offline
    } finally {
      clearTimeout(timer);
    }
  }

  private async pollTick(): Promise<void> {
    if (!this.started || this.inflightAbort !== null) return;
    const nowWall = Date.now();
    const nowElapsed = performance.now();

    if (nowWall < this.pausedUntilMs) return;

    if (this.isLastFixStale(nowElapsed, nowWall)) {
      this.resetSession();
      return;
    }

    const gps = this.latestGps;
    if (!gps || this.track.length === 0) return;
    if (!LocationQuality.canFeedRoadData(gps, nowElapsed, nowWall)) return;

    const decision = this.requestPolicy.shouldRequest(nowWall, gps, this.road.isValid);
    if (!decision.request) return;

    const generation = this.runGeneration;
    const dataGen = this.dataGeneration;
    const snapshot = [...this.track];
    const endpoint = decision.detection ? 'detection' : 'refresh';

    const params = new URLSearchParams({
      origin: `${gps.latitude},${gps.longitude}`,
      gps_direction: String(Math.trunc(gps.bearingDeg)),
      speed: String(gps.speedMps),
      point_list: buildCruisePointList(snapshot),
      ext_info: '20',
      coord_type: 'wgs84',
      ret_coordtype: 'gcj02',
    });

    const headers: Record<string, string> = {};
    if (this.customServerAk) {
      headers['X-Velora-Server-Ak'] = this.customServerAk;
    }

    const controller = new AbortController();
    this.inflightAbort = controller;
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.fetchTimeoutMs);
    if (this.serviceStatus.cruise !== 'ACTIVE') {
      this.serviceStatus = { ...this.serviceStatus, cruise: 'CONNECTING' };
      this.emit();
    }

    try {
      const resp = await fetch(`/api/cruise/${endpoint}?${params.toString()}`, {
        method: 'GET',
        headers,
        cache: 'no-store',
        signal: controller.signal,
      });
      if (generation !== this.runGeneration) return;

      const parsed = (await resp.json()) as BaiduCruiseResponse;
      const status = typeof parsed.status === 'number' ? parsed.status : -1;
      this.requestPolicy.onResponse(nowWall, status);

      const failure = ServiceFailurePolicy.classify(status, parsed.message);
      if (failure !== 'NONE') {
        if (resp.status === 503 && !this.customServerAk && !this.serverDefaultAkConfigured) {
          this.serviceStatus = { ...this.serviceStatus, cruise: 'UNCONFIGURED' };
        } else if (ServiceFailurePolicy.isServicePaused(failure)) {
          this.pausedUntilMs =
            nowWall +
            (failure === 'AUTH'
              ? ServiceFailurePolicy.AUTH_PAUSE_MS
              : ServiceFailurePolicy.QUOTA_PAUSE_MS);
          this.clearState();
          this.serviceStatus = {
            ...this.serviceStatus,
            cruise: failure === 'AUTH' ? 'EXPIRED' : 'QUOTA',
          };
        } else {
          this.serviceStatus = { ...this.serviceStatus, cruise: 'UNAVAILABLE' };
        }
        this.emit();
        return;
      }

      if (dataGen !== this.dataGeneration) return;
      const mapped = mapBaiduCruiseResponseToRoadData(parsed, gps, nowWall);
      const previous = this.road;
      const gcj = wgs84ToGcj02(gps.latitude, gps.longitude);
      this.passedCameraTracker.onRefresh(mapped.cameras);
      const activeCameras = this.passedCameraTracker.filterActive({
        cameras: mapped.cameras,
        carLatGcj02: gcj.lat,
        carLngGcj02: gcj.lng,
        speedMps: gps.speedMps,
        hasSpeed: gps.hasSpeed,
        bearingDeg: gps.bearingDeg,
        hasBearing: gps.hasBearing,
      });
      const laneState = {
        nowMs: nowWall,
        carLatGcj02: gcj.lat,
        carLngGcj02: gcj.lng,
        speedMps: gps.speedMps,
        hasSpeed: gps.hasSpeed,
        bearingDeg: gps.bearingDeg,
        hasBearing: gps.hasBearing,
      };
      this.cruiseLaneTracker.onRefresh(mapped.laneSegments ?? [], laneState);
      const activeLanes = this.cruiseLaneTracker.resolveLanes(laneState);
      const nearest = findNearestSpeedCamera(activeCameras);
      this.road = {
        ...mapped,
        cameras: activeCameras,
        lanes: activeLanes,
        cameraSpeedLimit:
          nearest?.speedLimit && nearest.speedLimit > 0 ? nearest.speedLimit : null,
        cameraAhead: nearest !== null,
        cameraType: nearest?.type ?? 'OTHER',
        distanceToCameraM: nearest?.distanceM ?? 0.0,
        interval: carryIntervalAcrossRefresh(previous, mapped),
      };
      this.serviceStatus = {
        ...this.serviceStatus,
        cruise: this.road.isValid ? 'ACTIVE' : 'UNAVAILABLE',
      };
      this.emit();
    } catch {
      if (generation !== this.runGeneration) return;
      if (controller.signal.aborted && !timedOut) return;
      this.serviceStatus = { ...this.serviceStatus, cruise: 'UNAVAILABLE' };
      this.emit();
    } finally {
      clearTimeout(timeoutId);
      if (this.inflightAbort === controller) {
        this.inflightAbort = null;
      }
    }
  }

  private updateLocalProgress(gps: GpsSample, nowWall: number): void {
    const current = this.road;
    if (!current.isValid) return;

    const gcj = wgs84ToGcj02(gps.latitude, gps.longitude);
    const activeLanes = this.cruiseLaneTracker.resolveLanes({
      nowMs: nowWall,
      carLatGcj02: gcj.lat,
      carLngGcj02: gcj.lng,
      speedMps: gps.speedMps,
      hasSpeed: gps.hasSpeed,
      bearingDeg: gps.bearingDeg,
      hasBearing: gps.hasBearing,
    });
    const lanesChanged = !lanesEqual(current.lanes, activeLanes);

    if (current.cameras.length === 0) {
      if (lanesChanged) {
        this.road = {
          ...current,
          lanes: activeLanes,
        };
        this.emit();
      }
      return;
    }

    const dtS =
      this.lastGpsAtMs > 0
        ? Math.max(0.0, Math.min(5.0, (gps.timestampMs - this.lastGpsAtMs) / 1000.0))
        : 0.0;
    this.lastGpsAtMs = gps.timestampMs;

    const measured = current.cameras.map((cam) =>
      cam.latitude === 0 && cam.longitude === 0
        ? cam
        : { ...cam, distanceM: haversineM(gcj.lat, gcj.lng, cam.latitude, cam.longitude) },
    );

    const cameras = this.passedCameraTracker.filterActive({
      cameras: measured,
      carLatGcj02: gcj.lat,
      carLngGcj02: gcj.lng,
      speedMps: gps.speedMps,
      hasSpeed: gps.hasSpeed,
      bearingDeg: gps.bearingDeg,
      hasBearing: gps.hasBearing,
    });

    const nearest = findNearestSpeedCamera(cameras);
    const intervalSpeedLimit = findIntervalSpeedLimit(cameras);

    let interval = current.interval;
    if (!(current.interval.phase === 'NONE' && gps.timestampMs < this.intervalCooldownUntilMs)) {
      const next = IntervalTracker.update(
        current.interval,
        cameras,
        gps.speedMps,
        dtS,
        gps.hasSpeed,
      );
      if (current.interval.phase === 'INSIDE' && next.phase === 'NONE') {
        this.intervalCooldownUntilMs = gps.timestampMs + INTERVAL_COOLDOWN_MS;
      }
      interval = next;
    }

    this.road = {
      ...current,
      cameras,
      lanes: activeLanes,
      interval,
      cameraSpeedLimit: nearest?.speedLimit && nearest.speedLimit > 0 ? nearest.speedLimit : null,
      intervalSpeedLimit,
      cameraAhead: nearest !== null,
      cameraType: nearest?.type ?? 'OTHER',
      distanceToCameraM: nearest?.distanceM ?? 0.0,
    };
    this.emit();
  }

  private isLastFixStale(nowElapsedMs: number, nowWallMs: number): boolean {
    if (!this.latestGps) return false;
    return (
      LocationQuality.ageMs(this.latestGps, nowElapsedMs, nowWallMs) >
      LocationQuality.DATA_MAX_AGE_MS
    );
  }

  private clearState(): void {
    this.dataGeneration += 1;
    this.lastGpsAtMs = 0;
    this.intervalCooldownUntilMs = 0;
    this.passedCameraTracker.reset();
    this.cruiseLaneTracker.reset();
    this.requestPolicy.resetSession();
    this.latestGps = null;
    this.track = [];
    this.road = createEmptyRoadData();
    if (this.serviceStatus.cruise === 'ACTIVE' || this.serviceStatus.cruise === 'CONNECTING') {
      this.serviceStatus = { ...this.serviceStatus, cruise: 'IDLE' };
    }
    this.emit();
  }

  private cancelInflight(): void {
    if (this.inflightAbort) {
      this.inflightAbort.abort();
      this.inflightAbort = null;
    }
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }
}

function findNearestSpeedCamera(cameras: CameraInfo[]): CameraInfo | null {
  let best: CameraInfo | null = null;
  for (const c of cameras) {
    if (!isSpeedEnforcement(c.type)) continue;
    if (!best || c.distanceM < best.distanceM) best = c;
  }
  return best;
}

function findIntervalSpeedLimit(cameras: CameraInfo[]): number | null {
  let best: CameraInfo | null = null;
  for (const c of cameras) {
    if (
      (c.rawType === INTERVAL_START_RAW || c.rawType === INTERVAL_END_RAW) &&
      (c.speedLimit ?? 0) > 0
    ) {
      if (!best || c.distanceM < best.distanceM) best = c;
    }
  }
  return best?.speedLimit ?? null;
}
