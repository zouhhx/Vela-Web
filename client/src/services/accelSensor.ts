export type AccelSensorCallback = (
  linearMagnitudeMps2: number,
  gyroMagnitudeRadS: number,
  eventMs: number,
) => void;

type DeviceMotionEventWithPermission = typeof DeviceMotionEvent & {
  requestPermission?: () => Promise<'granted' | 'denied'>;
};

/**
 * Browser DeviceMotionEvent adapter for optional 0-100 accelerometer launch assist.
 * Requests iOS permission ONLY when explicitly invoked from a user tap gesture.
 */
export class AccelSensorService {
  private listening = false;
  private callback: AccelSensorCallback | null = null;
  private gravX = 0;
  private gravY = 0;
  private gravZ = 0;
  private gravInit = false;

  private readonly handleMotion = (event: DeviceMotionEvent) => {
    if (!this.listening || !this.callback) return;

    let ax = 0;
    let ay = 0;
    let az = 0;
    const lin = event.acceleration;
    if (lin && lin.x !== null && lin.y !== null && lin.z !== null) {
      ax = lin.x;
      ay = lin.y;
      az = lin.z;
    } else if (
      event.accelerationIncludingGravity &&
      event.accelerationIncludingGravity.x !== null &&
      event.accelerationIncludingGravity.y !== null &&
      event.accelerationIncludingGravity.z !== null
    ) {
      const gx = event.accelerationIncludingGravity.x;
      const gy = event.accelerationIncludingGravity.y;
      const gz = event.accelerationIncludingGravity.z;
      if (!this.gravInit) {
        this.gravX = gx;
        this.gravY = gy;
        this.gravZ = gz;
        this.gravInit = true;
      } else {
        const alpha = 0.8;
        this.gravX = alpha * this.gravX + (1 - alpha) * gx;
        this.gravY = alpha * this.gravY + (1 - alpha) * gy;
        this.gravZ = alpha * this.gravZ + (1 - alpha) * gz;
      }
      ax = gx - this.gravX;
      ay = gy - this.gravY;
      az = gz - this.gravZ;
    }

    const linearMag = Math.hypot(ax, ay, az);
    const rot = event.rotationRate;
    const degToRad = Math.PI / 180;
    const rx = (rot?.alpha ?? 0) * degToRad;
    const ry = (rot?.beta ?? 0) * degToRad;
    const rz = (rot?.gamma ?? 0) * degToRad;
    const gyroMag = Math.hypot(rx, ry, rz);

    if (Number.isFinite(linearMag) && Number.isFinite(gyroMag)) {
      this.callback(linearMag, gyroMag, performance.now());
    }
  };

  isSupported(): boolean {
    return typeof window !== 'undefined' && 'DeviceMotionEvent' in window;
  }

  /** Must be invoked directly inside a user tap handler on iOS Safari. */
  async requestPermission(): Promise<boolean> {
    if (!this.isSupported()) return false;
    const ctor = window.DeviceMotionEvent as DeviceMotionEventWithPermission;
    if (typeof ctor.requestPermission === 'function') {
      try {
        const result = await ctor.requestPermission();
        return result === 'granted';
      } catch {
        return false;
      }
    }
    return true;
  }

  start(callback: AccelSensorCallback): boolean {
    if (!this.isSupported()) return false;
    this.callback = callback;
    if (this.listening) return true;
    this.gravInit = false;
    this.listening = true;
    window.addEventListener('devicemotion', this.handleMotion, { passive: true });
    return true;
  }

  stop(): void {
    if (!this.listening) return;
    this.listening = false;
    this.callback = null;
    window.removeEventListener('devicemotion', this.handleMotion);
  }
}
