import { type LatLng, haversineM } from '../../domain/coordUtil';

export const CAMERA_FOLLOW_GOOD_ACCURACY_M = 25.0;
export const CAMERA_FOLLOW_MIN_DEADBAND_M = 20.0;
export const CAMERA_FOLLOW_ACCURACY_DEADBAND_FACTOR = 0.8;
export const CAMERA_FOLLOW_MOVING_SPEED_MPS = 1.0;
export const CAMERA_FOLLOW_CONVERGE_DURATION_MS = 420;
export const CAMERA_FOLLOW_CONVERGE_MIN_OFFSET_M = 0.5;
export const CAMERA_FOLLOW_CONVERGE_MAX_OFFSET_M = 200.0;
export const CAMERA_FOLLOW_PROGRAMMATIC_YIELD_MS = 460;
export const CAMERA_FOLLOW_ZOOM_TIMEOUT_MS = 10_000;
const PROGRAMMATIC_MOVEEND_MIN_ELAPSED_MS = 50;

export interface CameraFollowStep {
  center: LatLng | null;
  shouldApply: boolean;
  animating: boolean;
}

export interface CameraFollowEvaluateParams {
  markerPos: LatLng;
  currentMapCenter?: LatLng | null;
  markerHardJumped?: boolean;
  follow: boolean;
  isMoving: boolean;
  accuracyM: number;
  nowMs: number;
  reducedMotion: boolean;
  visible: boolean;
}

export interface CameraFollowResumeOptions {
  follow: boolean;
  reducedMotion: boolean;
  visible: boolean;
}

/**
 * Pure display-layer camera follow state machine for browse/cruise maps (CE-025).
 *
 * Strictly visual-only: consumes map-projection display coordinates (from
 * `BrowseCarMarkerSmoother`) and read-only motion/accuracy/gesture flags, and outputs
 * camera centers solely for immediate `map.setCenter(...)` calls. Never feeds back into
 * speed, cameras, intervals, lanes, or route matching.
 *
 * - Zero deadband when moving (`>= 1.0 m/s`) or under good outdoor GNSS (`accuracyM <= 25 m`),
 *   so background map movement stays locked in lockstep with the smoothed blue dot;
 * - Keeps indoor/coarse anti-jitter deadband (`max(20 m, accuracyM * 0.8)`) only when
 *   stationary with coarse/unknown accuracy (`> 25 m`);
 * - Absorbs residual offsets (deadband exit, `follow` false->true, pinch-zoom end, or
 *   programmatic recenter end) via 420 ms cubic ease-out relative-offset decay
 *   `camera = markerPos + offset * (1 - t)^3`, avoiding lag at highway speed or frame drops;
 * - Yields to user drag (permanent detach until recenter/collapse), user zoom (temporary
 *   pause preserving new zoom level), and programmatic zoom/recenter animations;
 * - Snaps immediately and stops animating on teleports (>200 m), hidden view, or reducedMotion.
 */
export class BrowseMapCameraFollower {
  private lastAppliedCenter: LatLng | null = null;
  private userDetached = false;
  private userModifiedZoom = false;
  private zooming = false;
  private zoomStartMs = 0;
  private wasFollowing = false;
  private inDeadband = false;
  private pendingHardSnap = false;
  private programmaticStartMs = 0;
  private programmaticUntilMs = 0;

  private converging = false;
  private convergeStartMs = 0;
  private convergeDurationMs = CAMERA_FOLLOW_CONVERGE_DURATION_MS;
  private offsetLat = 0;
  private offsetLng = 0;

  reset(): void {
    this.lastAppliedCenter = null;
    this.userDetached = false;
    this.userModifiedZoom = false;
    this.zooming = false;
    this.zoomStartMs = 0;
    this.wasFollowing = false;
    this.inDeadband = false;
    this.pendingHardSnap = false;
    this.programmaticStartMs = 0;
    this.programmaticUntilMs = 0;
    this.clearConvergence();
  }

  seed(center: LatLng): void {
    this.reset();
    this.lastAppliedCenter = { lat: center.lat, lng: center.lng };
  }

  onPositionLost(): void {
    this.lastAppliedCenter = null;
    this.pendingHardSnap = true;
    this.zooming = false;
    this.zoomStartMs = 0;
    this.wasFollowing = false;
    this.inDeadband = false;
    this.clearConvergence();
  }

  onUserDragStart(): void {
    this.userDetached = true;
    this.zooming = false;
    this.zoomStartMs = 0;
    this.pendingHardSnap = false;
    this.programmaticStartMs = 0;
    this.programmaticUntilMs = 0;
    this.wasFollowing = false;
    this.inDeadband = false;
    this.clearConvergence();
  }

  /**
   * Pauses camera center locking during user pinch/wheel/double-click zoom without
   * detaching follow (so the user's chosen zoom level is preserved after zoom ends).
   * Ignored while a programmatic zoom/recenter animation is in flight.
   */
  onUserZoomStart(nowMs: number): boolean {
    if (this.isInProgrammaticMove(nowMs)) {
      return false;
    }
    this.zooming = true;
    this.zoomStartMs = nowMs;
    this.userModifiedZoom = true;
    this.wasFollowing = false;
    this.inDeadband = false;
    this.clearConvergence();
    return true;
  }

  /**
   * Resumes follow after user zoom ends (unless user had already dragged away),
   * keeping the new zoom level and smoothly converging any residual center offset.
   */
  onUserZoomEnd(
    currentMapCenter: LatLng | null,
    markerPos: LatLng | null,
    nowMs: number,
    options: CameraFollowResumeOptions,
  ): boolean {
    if (!this.zooming) {
      return false;
    }
    this.zooming = false;
    this.zoomStartMs = 0;
    const baseCenter = currentMapCenter
      ? { lat: currentMapCenter.lat, lng: currentMapCenter.lng }
      : this.lastAppliedCenter;
    if (baseCenter) {
      this.lastAppliedCenter = baseCenter;
    }
    if (this.userDetached || !options.follow || !markerPos) {
      return false;
    }
    this.wasFollowing = true;
    this.inDeadband = false;
    return this.armConvergence(baseCenter, markerPos, nowMs, options.reducedMotion, options.visible);
  }

  /**
   * Starts a programmatic zoom+center transition (one-tap recenter or collapse restore).
   * Clears user detach / custom zoom and yields per-frame `setCenter` until the SDK
   * transition settles so we never cancel the SDK's smooth recenter animation.
   */
  beginProgrammaticMove(
    targetCenter: LatLng | null,
    nowMs: number,
    durationMs: number = CAMERA_FOLLOW_PROGRAMMATIC_YIELD_MS,
  ): void {
    this.userDetached = false;
    this.userModifiedZoom = false;
    this.zooming = false;
    this.zoomStartMs = 0;
    this.pendingHardSnap = false;
    this.wasFollowing = false;
    this.inDeadband = false;
    this.clearConvergence();
    if (targetCenter) {
      this.lastAppliedCenter = { lat: targetCenter.lat, lng: targetCenter.lng };
    }
    if (durationMs > 0) {
      this.programmaticStartMs = nowMs;
      this.programmaticUntilMs = nowMs + durationMs;
    } else {
      this.programmaticStartMs = 0;
      this.programmaticUntilMs = 0;
    }
  }

  /**
   * Releases programmatic animation yield early when the map SDK signals `moveend`/`zoomend`.
   */
  onProgrammaticMoveEnd(
    currentMapCenter: LatLng | null,
    markerPos: LatLng | null,
    nowMs: number,
    options: CameraFollowResumeOptions,
  ): boolean {
    if (!this.isInProgrammaticMove(nowMs)) {
      return false;
    }
    if (nowMs - this.programmaticStartMs < PROGRAMMATIC_MOVEEND_MIN_ELAPSED_MS) {
      return false;
    }
    this.programmaticStartMs = 0;
    this.programmaticUntilMs = 0;
    const baseCenter = currentMapCenter
      ? { lat: currentMapCenter.lat, lng: currentMapCenter.lng }
      : this.lastAppliedCenter;
    if (baseCenter) {
      this.lastAppliedCenter = baseCenter;
    }
    if (this.userDetached || this.zooming || !options.follow || !markerPos) {
      return false;
    }
    this.wasFollowing = true;
    this.inDeadband = false;
    return this.armConvergence(baseCenter, markerPos, nowMs, options.reducedMotion, options.visible);
  }

  evaluate(params: CameraFollowEvaluateParams): CameraFollowStep {
    const {
      markerPos,
      currentMapCenter = null,
      markerHardJumped = false,
      follow,
      isMoving,
      accuracyM,
      nowMs,
      reducedMotion,
      visible,
    } = params;

    // Bounded timeout guard in case the map SDK drops `zoomend` (e.g. zoom limit clamp or touchcancel).
    if (
      this.zooming &&
      this.zoomStartMs > 0 &&
      nowMs - this.zoomStartMs >= CAMERA_FOLLOW_ZOOM_TIMEOUT_MS
    ) {
      this.zooming = false;
      this.zoomStartMs = 0;
    }

    // Auto-release programmatic yield once bounded fallback window elapses.
    if (this.programmaticUntilMs > 0 && nowMs >= this.programmaticUntilMs) {
      this.programmaticStartMs = 0;
      this.programmaticUntilMs = 0;
      const baseCenter = currentMapCenter ?? this.lastAppliedCenter;
      if (baseCenter) {
        this.lastAppliedCenter = { lat: baseCenter.lat, lng: baseCenter.lng };
      }
      if (follow && !this.userDetached && !this.zooming) {
        this.wasFollowing = true;
        this.inDeadband = false;
        this.armConvergence(baseCenter, markerPos, nowMs, reducedMotion, visible);
      }
    }

    if (this.userDetached || this.zooming || this.isInProgrammaticMove(nowMs)) {
      this.wasFollowing = false;
      return { center: null, shouldApply: false, animating: false };
    }

    if (!follow) {
      this.wasFollowing = false;
      this.inDeadband = false;
      this.clearConvergence();
      return { center: null, shouldApply: false, animating: false };
    }

    if (this.pendingHardSnap) {
      this.pendingHardSnap = false;
      this.wasFollowing = true;
      this.inDeadband = false;
      this.clearConvergence();
      return this.commitCenter(markerPos, false);
    }

    const hasKnownGoodAccuracy =
      Number.isFinite(accuracyM) && accuracyM > 0 && accuracyM <= CAMERA_FOLLOW_GOOD_ACCURACY_M;
    const useZeroDeadband = isMoving || hasKnownGoodAccuracy;

    if (!useZeroDeadband) {
      const safeAcc = Number.isFinite(accuracyM) && accuracyM > 0 ? accuracyM : 0;
      const deadbandM = Math.max(
        CAMERA_FOLLOW_MIN_DEADBAND_M,
        safeAcc * CAMERA_FOLLOW_ACCURACY_DEADBAND_FACTOR,
      );
      const anchor = this.lastAppliedCenter ?? currentMapCenter;
      if (
        anchor &&
        !this.converging &&
        haversineM(anchor.lat, anchor.lng, markerPos.lat, markerPos.lng) < deadbandM
      ) {
        this.inDeadband = true;
        this.wasFollowing = true;
        return { center: null, shouldApply: false, animating: false };
      }
      if (this.inDeadband) {
        this.inDeadband = false;
        if (!markerHardJumped) {
          this.armConvergence(anchor, markerPos, nowMs, reducedMotion, visible);
        }
      }
    } else if (this.inDeadband) {
      this.inDeadband = false;
      if (!markerHardJumped) {
        this.armConvergence(
          currentMapCenter ?? this.lastAppliedCenter,
          markerPos,
          nowMs,
          reducedMotion,
          visible,
        );
      }
    }

    if (markerHardJumped) {
      this.wasFollowing = true;
      this.inDeadband = false;
      this.clearConvergence();
      return this.commitCenter(markerPos, false);
    }

    if (!this.wasFollowing) {
      this.wasFollowing = true;
      this.armConvergence(
        currentMapCenter ?? this.lastAppliedCenter,
        markerPos,
        nowMs,
        reducedMotion,
        visible,
      );
    }

    if (reducedMotion || !visible) {
      this.clearConvergence();
      return this.commitCenter(markerPos, false);
    }

    if (this.converging) {
      const rawT =
        this.convergeDurationMs > 0 ? (nowMs - this.convergeStartMs) / this.convergeDurationMs : 1;
      if (rawT >= 1) {
        this.clearConvergence();
        return this.commitCenter(markerPos, false);
      }
      const t = Math.max(0, rawT);
      const remain = (1 - t) * (1 - t) * (1 - t);
      const blended: LatLng = {
        lat: markerPos.lat + this.offsetLat * remain,
        lng: markerPos.lng + this.offsetLng * remain,
      };
      return this.commitCenter(blended, true);
    }

    return this.commitCenter(markerPos, false);
  }

  /**
   * Immediately settles any active convergence onto `markerPos` when occluded/backgrounded.
   * Also resets any in-flight `zooming` state (preserving `userModifiedZoom` for collapse
   * restore) so a missed `zoomend` on hide/background can never lock follow permanently.
   * Returns `null` when camera should remain untouched (detached, not following, or
   * mid-programmatic animation).
   */
  snapToTarget(
    markerPos: LatLng | null,
    options: { follow: boolean },
    nowMs: number,
  ): LatLng | null {
    this.zooming = false;
    this.zoomStartMs = 0;
    this.clearConvergence();
    if (
      !markerPos ||
      !options.follow ||
      this.userDetached ||
      this.isInProgrammaticMove(nowMs)
    ) {
      return null;
    }
    const next: LatLng = { lat: markerPos.lat, lng: markerPos.lng };
    this.lastAppliedCenter = next;
    this.pendingHardSnap = false;
    this.inDeadband = false;
    this.wasFollowing = true;
    return next;
  }

  isUserDetached(): boolean {
    return this.userDetached;
  }

  isZooming(nowMs?: number): boolean {
    if (
      nowMs !== undefined &&
      this.zooming &&
      this.zoomStartMs > 0 &&
      nowMs - this.zoomStartMs >= CAMERA_FOLLOW_ZOOM_TIMEOUT_MS
    ) {
      return false;
    }
    return this.zooming;
  }

  isConverging(): boolean {
    return this.converging;
  }

  isInProgrammaticMove(nowMs: number): boolean {
    return this.programmaticUntilMs > 0 && nowMs < this.programmaticUntilMs;
  }

  needsCollapseRestore(): boolean {
    return this.userDetached || this.userModifiedZoom;
  }

  getLastAppliedCenter(): LatLng | null {
    return this.lastAppliedCenter;
  }

  private armConvergence(
    fromCenter: LatLng | null,
    markerPos: LatLng,
    nowMs: number,
    reducedMotion: boolean,
    visible: boolean,
  ): boolean {
    if (!fromCenter || reducedMotion || !visible) {
      this.clearConvergence();
      return false;
    }
    const distM = haversineM(fromCenter.lat, fromCenter.lng, markerPos.lat, markerPos.lng);
    if (
      distM < CAMERA_FOLLOW_CONVERGE_MIN_OFFSET_M ||
      distM > CAMERA_FOLLOW_CONVERGE_MAX_OFFSET_M
    ) {
      this.clearConvergence();
      return false;
    }
    this.offsetLat = fromCenter.lat - markerPos.lat;
    this.offsetLng = fromCenter.lng - markerPos.lng;
    this.convergeStartMs = nowMs;
    this.convergeDurationMs = CAMERA_FOLLOW_CONVERGE_DURATION_MS;
    this.converging = true;
    return true;
  }

  private commitCenter(target: LatLng, animating: boolean): CameraFollowStep {
    const prev = this.lastAppliedCenter;
    const changed = !prev || prev.lat !== target.lat || prev.lng !== target.lng;
    const next: LatLng = { lat: target.lat, lng: target.lng };
    this.lastAppliedCenter = next;
    return {
      center: next,
      shouldApply: changed,
      animating,
    };
  }

  private clearConvergence(): void {
    this.converging = false;
    this.offsetLat = 0;
    this.offsetLng = 0;
  }
}
