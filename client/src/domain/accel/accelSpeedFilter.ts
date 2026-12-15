const MPS_TO_KMH = 3.6;
const MAX_PLAUSIBLE_ACCEL = 12.0;
const PREDICT_MAX_AGE_SECONDS = 2.0;
const CORRECTION_TAU_SECONDS = 0.12;

/**
 * 1:1 port of Android AccelSpeedFilter.kt.
 * Between-fix speed prediction and smooth correction filter for live display only;
 * never drives timing or voice milestone triggers.
 */
export class AccelSpeedFilter {
  private lastFixMs = 0;
  private baseMs = 0;
  private lastTickMs = 0;
  private measuredSpeed = 0.0;
  private baseSpeed = 0.0;
  private displaySpeed = 0.0;
  private correction = 0.0;
  private accelEstimate = 0.0;
  private intervalEmaSeconds = 0.0;
  private maxKmhVal = 0.0;

  onFix(speedMps: number, elapsedMs: number): void {
    if (!Number.isFinite(speedMps) || speedMps < 0.0 || elapsedMs <= 0) return;
    if (this.lastFixMs > 0 && elapsedMs <= this.lastFixMs) return;

    const dtFix = this.lastFixMs > 0 ? (elapsedMs - this.lastFixMs) / 1000.0 : 0.0;
    if (dtFix > 0.02 && dtFix < 5.0) {
      let rawAccel = (speedMps - this.measuredSpeed) / dtFix;
      rawAccel = Math.max(-MAX_PLAUSIBLE_ACCEL, Math.min(MAX_PLAUSIBLE_ACCEL, rawAccel));
      if (speedMps < 0.6 && this.measuredSpeed < 0.6) rawAccel = 0.0;
      this.accelEstimate = this.accelEstimate * 0.65 + rawAccel * 0.35;
      this.intervalEmaSeconds =
        this.intervalEmaSeconds <= 0.0 ? dtFix : this.intervalEmaSeconds * 0.7 + dtFix * 0.3;
    } else if (dtFix >= 5.0) {
      this.accelEstimate = 0.0;
      this.intervalEmaSeconds = 0.0;
    }

    let correctionAtFix = this.displaySpeed - speedMps;
    if (dtFix > 3.0) correctionAtFix = 0.0;
    this.baseSpeed = speedMps;
    this.baseMs = elapsedMs;
    this.correction = correctionAtFix;
    this.measuredSpeed = speedMps;
    this.lastFixMs = elapsedMs;
    if (speedMps > 0.8) {
      this.maxKmhVal = Math.max(this.maxKmhVal, speedMps * MPS_TO_KMH);
    }
  }

  tick(nowMs: number): number {
    if (this.lastFixMs <= 0) {
      this.displaySpeed = 0.0;
      this.lastTickMs = nowMs;
      return 0.0;
    }
    if (this.lastTickMs === 0) {
      this.lastTickMs = nowMs;
      return this.displayKmh();
    }
    let dt = (nowMs - this.lastTickMs) / 1000.0;
    if (dt <= 0.0) return this.displayKmh();
    if (dt > 0.25) dt = 0.25;

    const age = (nowMs - this.lastFixMs) / 1000.0;
    const accel = age <= PREDICT_MAX_AGE_SECONDS ? this.accelEstimate : 0.0;
    let predicted = this.baseSpeed + accel * ((nowMs - this.baseMs) / 1000.0);
    if (predicted < 0.0) predicted = 0.0;
    this.correction *= Math.exp(-dt / CORRECTION_TAU_SECONDS);
    this.displaySpeed = predicted + this.correction;
    if (this.displaySpeed < 0.0) this.displaySpeed = 0.0;
    this.lastTickMs = nowMs;
    return this.displayKmh();
  }

  displayKmh(): number {
    const v = this.displaySpeed < 0.4 ? 0.0 : this.displaySpeed;
    return v * MPS_TO_KMH;
  }

  maxKmh(): number {
    return this.maxKmhVal;
  }

  gpsRateHz(): number {
    if (this.intervalEmaSeconds <= 0.0) return 0.0;
    return Math.max(0.0, Math.min(20.0, 1.0 / this.intervalEmaSeconds));
  }

  reset(): void {
    this.lastFixMs = 0;
    this.baseMs = 0;
    this.lastTickMs = 0;
    this.measuredSpeed = 0.0;
    this.baseSpeed = 0.0;
    this.displaySpeed = 0.0;
    this.correction = 0.0;
    this.accelEstimate = 0.0;
    this.intervalEmaSeconds = 0.0;
    this.maxKmhVal = 0.0;
  }
}
