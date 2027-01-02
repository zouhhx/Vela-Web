import { type LatLng, haversineM } from '../../domain/coordUtil';

export const MARKER_SMOOTH_MIN_DISTANCE_M = 0.8;
export const MARKER_SMOOTH_MAX_DISTANCE_M = 200.0;
export const MARKER_SMOOTH_MAX_GAP_MS = 5_000;
export const MARKER_SMOOTH_MIN_DURATION_MS = 350;
export const MARKER_SMOOTH_MAX_DURATION_MS = 1_500;
export const MARKER_SMOOTH_DEFAULT_DURATION_MS = 1_000;

export interface MarkerSmoothSample {
  position: LatLng;
  animating: boolean;
}

/**
 * Pure display-layer linear interpolator for the browse/cruise map marker (CE-019).
 *
 * Strictly visual-only: interpolated coordinates MUST ONLY feed `marker.setPosition()`
 * and must NEVER flow back to speed, cameras, lanes, road matching, or camera follow.
 *
 * - Smooths only plausible driving steps (`0.8 m <= dist <= 200 m` and `gap <= 5 s`);
 * - Adapts duration to observed GPS cadence clamped to `350–1500 ms`;
 * - Snaps immediately on first fix, micro-jitter, teleports (>200 m), background/stale
 *   gaps (>5 s), `prefers-reduced-motion`, or hidden view (`!visible`).
 */
export class BrowseCarMarkerSmoother {
  private current: LatLng | null = null;
  private from: LatLng | null = null;
  private to: LatLng | null = null;
  private startMs = 0;
  private durationMs = MARKER_SMOOTH_DEFAULT_DURATION_MS;
  private animating = false;
  private lastTargetAtMs: number | null = null;
  private lastPushHardJumped = false;

  reset(): void {
    this.current = null;
    this.from = null;
    this.to = null;
    this.startMs = 0;
    this.durationMs = MARKER_SMOOTH_DEFAULT_DURATION_MS;
    this.animating = false;
    this.lastTargetAtMs = null;
    this.lastPushHardJumped = false;
  }

  snap(target: LatLng, nowMs: number): LatLng {
    const pt = { lat: target.lat, lng: target.lng };
    this.current = pt;
    this.from = pt;
    this.to = pt;
    this.startMs = nowMs;
    this.animating = false;
    this.lastTargetAtMs = nowMs;
    this.lastPushHardJumped = true;
    return pt;
  }

  /**
   * Immediately settles any active tween onto the latest target (used on hide / background).
   */
  snapToTarget(nowMs: number): LatLng | null {
    if (!this.to) return this.current;
    return this.snap(this.to, nowMs);
  }

  pushTarget(
    target: LatLng,
    nowMs: number,
    options: { reducedMotion: boolean; visible: boolean },
  ): MarkerSmoothSample {
    if (!this.current || options.reducedMotion || !options.visible) {
      return { position: this.snap(target, nowMs), animating: false };
    }

    const base = this.sample(nowMs).position;
    const gapMs = this.lastTargetAtMs !== null ? nowMs - this.lastTargetAtMs : null;
    const distM = haversineM(base.lat, base.lng, target.lat, target.lng);

    if (distM < MARKER_SMOOTH_MIN_DISTANCE_M) {
      const snapped = this.snap(target, nowMs);
      // Micro-jitter (<0.8 m) settles in place without flagging a hard jump, so
      // stationary coarse-accuracy camera deadband is never pierced.
      this.lastPushHardJumped = false;
      return { position: snapped, animating: false };
    }

    if (
      distM > MARKER_SMOOTH_MAX_DISTANCE_M ||
      (gapMs !== null && (gapMs <= 0 || gapMs > MARKER_SMOOTH_MAX_GAP_MS))
    ) {
      return { position: this.snap(target, nowMs), animating: false };
    }

    const rawDuration = gapMs !== null ? Math.round(gapMs) : MARKER_SMOOTH_DEFAULT_DURATION_MS;
    this.durationMs = Math.max(
      MARKER_SMOOTH_MIN_DURATION_MS,
      Math.min(MARKER_SMOOTH_MAX_DURATION_MS, rawDuration),
    );
    this.from = { lat: base.lat, lng: base.lng };
    this.to = { lat: target.lat, lng: target.lng };
    this.startMs = nowMs;
    this.animating = true;
    this.lastTargetAtMs = nowMs;
    this.lastPushHardJumped = false;
    this.current = this.from;

    return { position: this.from, animating: true };
  }

  sample(nowMs: number): MarkerSmoothSample {
    if (!this.animating || !this.from || !this.to) {
      const pos = this.current ?? this.to ?? { lat: 0, lng: 0 };
      return { position: pos, animating: false };
    }
    const rawT = this.durationMs > 0 ? (nowMs - this.startMs) / this.durationMs : 1;
    if (rawT >= 1) {
      const end = { lat: this.to.lat, lng: this.to.lng };
      this.current = end;
      this.animating = false;
      return { position: end, animating: false };
    }
    const t = Math.max(0, rawT);
    const pos: LatLng = {
      lat: this.from.lat + (this.to.lat - this.from.lat) * t,
      lng: this.from.lng + (this.to.lng - this.from.lng) * t,
    };
    this.current = pos;
    return { position: pos, animating: true };
  }

  isAnimating(): boolean {
    return this.animating;
  }

  hasPosition(): boolean {
    return this.current !== null || this.to !== null;
  }

  /**
   * True when the most recent `snap`/`pushTarget` performed a genuine hard jump
   * (first fix, `reducedMotion`, `!visible`, teleport >200 m, or gap <=0 / >5 s),
   * and false for micro-jitter (<0.8 m) or normal smooth interpolation.
   */
  didLastPushHardJump(): boolean {
    return this.lastPushHardJumped;
  }

  getDurationMs(): number {
    return this.durationMs;
  }
}
