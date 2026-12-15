export type CruiseLowerTier = 'SPACIOUS' | 'BALANCED' | 'COMPACT';

export interface CruiseLowerMetrics {
  tier: CruiseLowerTier;
  pairAvgAndLight: boolean;
  compactCapsules: boolean;
  spaciousCapsules: boolean;
  avgDiameter: number;
}

/**
 * 1:1 port of Android resolveCruiseLowerMetrics (CruiseScreen.kt).
 * Deterministic 3-tier sizing for portrait lower-zone cruise elements below the fixed SpeedGauge.
 */
export function resolveCruiseLowerMetrics(params: {
  belowHeight: number;
  showAvg: boolean;
  hasCamera: boolean;
  hasTrafficLight: boolean;
  multiDirLight: boolean;
}): CruiseLowerMetrics {
  const { belowHeight, showAvg, hasCamera, hasTrafficLight, multiDirLight } = params;
  const pairAvgAndLight = showAvg && hasTrafficLight;
  const totalSlots =
    (showAvg ? 1 : 0) + (hasCamera ? 1 : 0) + (hasTrafficLight && !pairAvgAndLight ? 1 : 0);
  const tightBelow = belowHeight < 225;

  let tier: CruiseLowerTier;
  if (tightBelow || totalSlots >= 3 || pairAvgAndLight) {
    tier = 'COMPACT';
  } else if (belowHeight >= 220 && totalSlots <= 1 && !multiDirLight) {
    tier = 'SPACIOUS';
  } else if (belowHeight >= 245 && !showAvg && totalSlots === 2 && !multiDirLight) {
    tier = 'SPACIOUS';
  } else {
    tier = 'BALANCED';
  }

  if (tier === 'SPACIOUS') {
    return {
      tier,
      pairAvgAndLight: false,
      compactCapsules: false,
      spaciousCapsules: true,
      avgDiameter: 128,
    };
  }
  if (tier === 'BALANCED') {
    return {
      tier,
      pairAvgAndLight: false,
      compactCapsules: false,
      spaciousCapsules: false,
      avgDiameter: 116,
    };
  }
  return {
    tier,
    pairAvgAndLight,
    compactCapsules: true,
    spaciousCapsules: false,
    avgDiameter: tightBelow ? 84 : pairAvgAndLight ? 90 : 94,
  };
}
