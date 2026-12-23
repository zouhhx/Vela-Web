export type CruiseLowerTier = 'SPACIOUS' | 'BALANCED' | 'COMPACT';

export interface CruiseLowerMetrics {
  tier: CruiseLowerTier;
  pairAvgAndLight: boolean;
  compactCapsules: boolean;
  spaciousCapsules: boolean;
  avgDiameter: number;
  laneCardWidth: number;
  laneCardHeight: number;
  laneArrowRatio: number;
}

export interface PortraitCruiseGeometry {
  usableWidth: number;
  usableHeight: number;
  portraitGauge: number;
  portraitSign: number;
  signSafePad: number;
  gaugeTop: number;
  belowHeight: number;
}

/**
 * Computes portrait cruise geometry strictly inside the safe-area-excluded content box
 * so bottom-anchored capsules (`belowHeight`) can never overlap the fixed SpeedGauge
 * even on iPhones with tall Dynamic Island + Home Indicator safe-area insets.
 */
export function computePortraitCruiseGeometry(
  contentWidth: number,
  contentHeight: number,
): PortraitCruiseGeometry {
  const usableWidth = Math.max(240, contentWidth);
  const usableHeight = Math.max(260, contentHeight);
  const signSafePad = 18;
  const minGauge = usableHeight < 460 ? 150 : 180;
  const portraitGauge = Math.min(
    296,
    Math.max(minGauge, usableWidth - 48),
    Math.max(minGauge, usableHeight * 0.4),
  );
  const portraitSign = Math.round(portraitGauge * 0.21);
  const gaugeTop = Math.max(signSafePad, (usableHeight - portraitGauge) / 2);
  const belowHeight = Math.max(0, usableHeight - gaugeTop - portraitGauge);
  return {
    usableWidth,
    usableHeight,
    portraitGauge,
    portraitSign,
    signSafePad,
    gaugeTop,
    belowHeight,
  };
}

/**
 * 1:1 port of Android v3.2.6 resolveCruiseLowerMetrics (CE-013):
 * Deterministic 3-tier sizing for portrait lower-zone cruise elements below the fixed SpeedGauge.
 * Avoids forcing single/dual non-avg slots into COMPACT on standard 360x780 / 390x844 phones
 * while keeping extreme concurrency (avg + lanes + camera + multi-dir light) clip-free.
 */
export function resolveCruiseLowerMetrics(params: {
  belowHeight: number;
  showAvg: boolean;
  hasLanes?: boolean;
  hasCamera: boolean;
  hasTrafficLight: boolean;
  multiDirLight: boolean;
}): CruiseLowerMetrics {
  const { belowHeight, showAvg, hasCamera, hasTrafficLight, multiDirLight } = params;
  const hasLanes = params.hasLanes ?? false;
  const pairAvgAndLight = showAvg && hasTrafficLight;
  const totalSlots =
    (showAvg ? 1 : 0) +
    (hasLanes ? 1 : 0) +
    (hasCamera ? 1 : 0) +
    (hasTrafficLight && !pairAvgAndLight ? 1 : 0);

  const extremeTight = belowHeight < 170;
  const avgTight = showAvg && totalSlots >= 2 && belowHeight < 210;

  let tier: CruiseLowerTier;
  if (extremeTight || totalSlots >= 3 || pairAvgAndLight || avgTight) {
    tier = 'COMPACT';
  } else if (belowHeight >= 185 && !showAvg && totalSlots <= 1 && !multiDirLight) {
    tier = 'SPACIOUS';
  } else if (belowHeight >= 195 && !showAvg && totalSlots === 2 && !multiDirLight) {
    tier = 'SPACIOUS';
  } else if (belowHeight >= 220 && totalSlots <= 1 && !multiDirLight) {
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
      laneCardWidth: 68,
      laneCardHeight: 58,
      laneArrowRatio: 0.64,
    };
  }
  if (tier === 'BALANCED') {
    return {
      tier,
      pairAvgAndLight: false,
      compactCapsules: false,
      spaciousCapsules: false,
      avgDiameter: 116,
      laneCardWidth: 58,
      laneCardHeight: 50,
      laneArrowRatio: 0.64,
    };
  }
  const avgDiameter = extremeTight
    ? 78
    : pairAvgAndLight && hasLanes
      ? 84
      : avgTight
        ? 84
        : pairAvgAndLight
          ? 90
          : 94;
  return {
    tier,
    pairAvgAndLight,
    compactCapsules: true,
    spaciousCapsules: false,
    avgDiameter,
    laneCardWidth: 48,
    laneCardHeight: 42,
    laneArrowRatio: 0.64,
  };
}
