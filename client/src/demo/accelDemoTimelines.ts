export type AccelDebugScenarioId =
  | 'STANDARD_RUN'
  | 'CASUAL_CREEP'
  | 'GPS_DROPOUT'
  | 'FINISH_SPIKE'
  | 'WAITING_GPS';

export interface AccelDebugScenarioMeta {
  readonly id: AccelDebugScenarioId;
  readonly label: string;
}

export interface AccelDebugStep {
  delayMs: number;
  speedKmh?: number;
  accelMps2?: number;
  clearFix?: boolean;
}

/**
 * 1:1 port of Android AccelDebugSimulator.kt (5 synthetic 1 Hz scenarios).
 */
export const ACCEL_DEBUG_SCENARIOS: readonly AccelDebugScenarioMeta[] = [
  { id: 'STANDARD_RUN', label: '标准 0–100' },
  { id: 'CASUAL_CREEP', label: '跟车误触' },
  { id: 'GPS_DROPOUT', label: '80 丢星' },
  { id: 'FINISH_SPIKE', label: '终点野值' },
  { id: 'WAITING_GPS', label: '无定位' },
];

export function accelDebugStepsFor(scenario: AccelDebugScenarioId): AccelDebugStep[] {
  switch (scenario) {
    case 'STANDARD_RUN':
      return [
        { delayMs: 0, speedKmh: 0.0 },
        { delayMs: 1_000, speedKmh: 0.0 },
        { delayMs: 1_000, speedKmh: 0.0 },
        { delayMs: 400, accelMps2: 4.2 },
        { delayMs: 180, accelMps2: 4.5 },
        { delayMs: 420, speedKmh: 18.0 },
        { delayMs: 1_000, speedKmh: 42.0 },
        { delayMs: 1_000, speedKmh: 66.0 },
        { delayMs: 1_000, speedKmh: 86.0 },
        { delayMs: 1_000, speedKmh: 103.0 },
        { delayMs: 1_000, speedKmh: 93.0 },
      ];
    case 'CASUAL_CREEP':
      return [
        { delayMs: 0, speedKmh: 0.0 },
        { delayMs: 1_000, speedKmh: 0.0 },
        { delayMs: 1_000, speedKmh: 0.0 },
        { delayMs: 1_000, speedKmh: 16.0 },
        { delayMs: 1_000, speedKmh: 31.0 },
        { delayMs: 1_000, speedKmh: 14.0 },
        { delayMs: 1_000, speedKmh: 0.0 },
        { delayMs: 1_000, speedKmh: 0.0 },
        { delayMs: 1_000, speedKmh: 0.0 },
      ];
    case 'GPS_DROPOUT':
      return [
        { delayMs: 0, speedKmh: 0.0 },
        { delayMs: 1_000, speedKmh: 0.0 },
        { delayMs: 1_000, speedKmh: 0.0 },
        { delayMs: 1_000, speedKmh: 22.0 },
        { delayMs: 1_000, speedKmh: 52.0 },
        { delayMs: 1_000, speedKmh: 72.0 },
        { delayMs: 1_000, speedKmh: 82.0 },
        { delayMs: 2_800 },
      ];
    case 'FINISH_SPIKE':
      return [
        { delayMs: 0, speedKmh: 0.0 },
        { delayMs: 1_000, speedKmh: 0.0 },
        { delayMs: 1_000, speedKmh: 0.0 },
        { delayMs: 1_000, speedKmh: 25.0 },
        { delayMs: 1_000, speedKmh: 62.0 },
        { delayMs: 1_000, speedKmh: 102.0 },
        { delayMs: 1_000, speedKmh: 68.0 },
      ];
    case 'WAITING_GPS':
      return [{ delayMs: 0, clearFix: true }];
  }
}
