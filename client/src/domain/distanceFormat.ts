export function formatDistance(meters: number): string {
  const m = Math.max(0.0, meters);
  if (m >= 1000.0) {
    return `${(m / 1000.0).toFixed(1)}km`;
  }
  return `${Math.round(m)}m`;
}
