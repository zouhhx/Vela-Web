export type CruiseLowerTier = 'SPACIOUS' | 'BALANCED' | 'COMPACT';

export interface CruiseLowerMetrics {
  tier: CruiseLowerTier;
  pairAvgAndLight: boolean;
  compactCapsules: boolean;
  spaciousCapsules: boolean;
  avgDiameter: number;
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
