export function filterSpeed(rawKmh: number, deadbandKmh: number = 2.0): number {
  const v = Math.max(0.0, rawKmh);
  return v < deadbandKmh ? 0.0 : v;
}
