import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  CRUISE_DEMO_STEPS,
  CRUISE_DEMO_TOTAL_DURATION_MS,
  buildCruiseDemoFrame,
  demoStepStartMs,
} from './cruiseDemoScenario';
import {
  LaneGuide,
  isForkBothLane,
  resolveLaneCardMinWidth,
} from '../ui/components/LaneGuide';
import {
  computePortraitCruiseGeometry,
  resolveCruiseLowerMetrics,
} from '../ui/screens/CruiseLayoutMetrics';
import {
  DARK_COLORS,
  SLM_MOTION,
  computeSeverePulseAlpha,
  lerpHexColor,
  speedGaugeAngleDeg,
  stepSpring,
} from '../ui/theme/tokens';

describe('CruiseDemoScenario (10-stage timeline)', () => {
  it('verifies plain overspeed has NO red and NO severe edge glow', () => {
    const idx = CRUISE_DEMO_STEPS.findIndex((s) => s.id === 'plain_overspeed');
    const frame = buildCruiseDemoFrame(demoStepStartMs(idx) + 500, 10);
    expect(frame.uiState.limit).toBe(80);
    expect(frame.uiState.speedKmh).toBeGreaterThan(80);
    expect(frame.uiState.cameraAhead).toBe(false);
    expect(frame.uiState.overSpeed).toBe('NORMAL');
    expect(frame.severeAlertActive).toBe(false);
  });

  it('verifies point camera OVER vs SEVERE alerts and full-screen edge glow', () => {
    const overIdx = CRUISE_DEMO_STEPS.findIndex((s) => s.id === 'point_camera_over');
    const overFrame = buildCruiseDemoFrame(demoStepStartMs(overIdx) + 500, 10);
    expect(overFrame.uiState.cameraAhead).toBe(true);
    expect(overFrame.uiState.cameraLimit).toBe(60);
    expect(overFrame.uiState.overSpeed).toBe('OVER');
    expect(overFrame.severeAlertActive).toBe(false);

    const sevIdx = CRUISE_DEMO_STEPS.findIndex((s) => s.id === 'point_camera_severe');
    const sevFrame = buildCruiseDemoFrame(demoStepStartMs(sevIdx) + 500, 10);
    expect(sevFrame.uiState.overSpeed).toBe('SEVERE');
    expect(sevFrame.severeAlertActive).toBe(true);
  });

  it('verifies interval inside severe avg triggers edge glow and switches capsule label near exit', () => {
    const insideIdx = CRUISE_DEMO_STEPS.findIndex((s) => s.id === 'interval_inside_normal');
    const earlyFrame = buildCruiseDemoFrame(demoStepStartMs(insideIdx) + 500, 10);
    expect(earlyFrame.uiState.cameraLabel).toBe('区间测速');

    const idx = CRUISE_DEMO_STEPS.findIndex((s) => s.id === 'interval_inside_severe');
    const frame = buildCruiseDemoFrame(demoStepStartMs(idx) + 500, 10);
    expect(frame.uiState.speedKmh).toBe(76);
    expect(frame.uiState.overSpeed).toBe('NORMAL');
    expect(frame.uiState.intervalAvgVisible).toBe(true);
    expect(frame.uiState.intervalAvg).toBe('SEVERE');
    expect(frame.severeAlertActive).toBe(true);

    const endIdx = CRUISE_DEMO_STEPS.findIndex((s) => s.id === 'max_density_concurrent');
    const nearEndFrame = buildCruiseDemoFrame(demoStepStartMs(endIdx) + 500, 10);
    expect(nearEndFrame.uiState.cameraLabel).toBe('区间测速结束');
  });

  it('covers all 10 stages and marks finished at total duration', () => {
    const stages = new Set(CRUISE_DEMO_STEPS.map((s) => s.stageNumber));
    expect(stages.size).toBe(10);
    const endFrame = buildCruiseDemoFrame(CRUISE_DEMO_TOTAL_DURATION_MS, 10);
    expect(endFrame.finished).toBe(true);
    expect(endFrame.uiState.limit).toBe(120);
    expect(endFrame.uiState.cameraAhead).toBe(false);
    expect(endFrame.severeAlertActive).toBe(false);
  });
});

describe('CruiseLayoutMetrics & theme physics', () => {
  it('resolves 3-tier lower metrics and pairs interval avg with traffic light', () => {
    const spacious = resolveCruiseLowerMetrics({
      belowHeight: 260,
      showAvg: false,
      hasCamera: true,
      hasTrafficLight: false,
      multiDirLight: false,
    });
    expect(spacious.tier).toBe('SPACIOUS');
    expect(spacious.spaciousCapsules).toBe(true);

    const concurrent = resolveCruiseLowerMetrics({
      belowHeight: 240,
      showAvg: true,
      hasCamera: true,
      hasTrafficLight: true,
      multiDirLight: true,
    });
    expect(concurrent.tier).toBe('COMPACT');
    expect(concurrent.pairAvgAndLight).toBe(true);
    expect(concurrent.avgDiameter).toBe(90);

    const tight = resolveCruiseLowerMetrics({
      belowHeight: 190,
      showAvg: true,
      hasCamera: true,
      hasTrafficLight: false,
      multiDirLight: false,
    });
    expect(tight.tier).toBe('COMPACT');
    expect(tight.avgDiameter).toBe(84);

    // CE-013: standard 360x780 / iPhone 15 Pro (belowHeight ~205-217) single/dual non-avg slots enter SPACIOUS
    const phoneSingleLane = resolveCruiseLowerMetrics({
      belowHeight: 205,
      showAvg: false,
      hasLanes: true,
      hasCamera: false,
      hasTrafficLight: false,
      multiDirLight: false,
    });
    expect(phoneSingleLane.tier).toBe('SPACIOUS');
    expect(phoneSingleLane.laneCardWidth).toBe(68);
    expect(phoneSingleLane.laneCardHeight).toBe(58);
    expect(phoneSingleLane.laneArrowRatio).toBe(0.64);

    const phoneLaneAndCam = resolveCruiseLowerMetrics({
      belowHeight: 210,
      showAvg: false,
      hasLanes: true,
      hasCamera: true,
      hasTrafficLight: false,
      multiDirLight: false,
    });
    expect(phoneLaneAndCam.tier).toBe('SPACIOUS');
    expect(phoneLaneAndCam.spaciousCapsules).toBe(true);

    // Extreme 4-way concurrency (avg + lanes + camera + multi-dir light) stays COMPACT and clip-free
    const fullConcurrent = resolveCruiseLowerMetrics({
      belowHeight: 210,
      showAvg: true,
      hasLanes: true,
      hasCamera: true,
      hasTrafficLight: true,
      multiDirLight: true,
    });
    expect(fullConcurrent.tier).toBe('COMPACT');
    expect(fullConcurrent.pairAvgAndLight).toBe(true);
    expect(fullConcurrent.avgDiameter).toBe(84);
    expect(fullConcurrent.laneCardWidth).toBe(48);
    expect(fullConcurrent.laneCardHeight).toBe(42);

    // Extreme short screen (< 170px) still enters COMPACT
    const veryShort = resolveCruiseLowerMetrics({
      belowHeight: 165,
      showAvg: false,
      hasLanes: true,
      hasCamera: false,
      hasTrafficLight: false,
      multiDirLight: false,
    });
    expect(veryShort.tier).toBe('COMPACT');
  });

  it('renders cruise LaneGuide with CE-004 1.28:1 FORK_BOTH wide canvas and expanded min-width', () => {
    expect(isForkBothLane(['LEFT', 'STRAIGHT', 'RIGHT'])).toBe(true);
    expect(isForkBothLane(['LEFT', 'STRAIGHT'])).toBe(false);
    // Compact 48x42: iconH = 26.88, iconW = 34.4, iconW + 14 = 48.4 -> ceil 49
    expect(resolveLaneCardMinWidth(['LEFT', 'STRAIGHT', 'RIGHT'], 48, 42, 0.64)).toBe(49);
    expect(resolveLaneCardMinWidth(['STRAIGHT'], 48, 42, 0.64)).toBe(48);

    const html = renderToStaticMarkup(
      createElement(LaneGuide, {
        lanes: [
          { directions: ['LEFT'] },
          { directions: ['LEFT', 'STRAIGHT', 'RIGHT'] },
          { directions: ['BUS'] },
        ],
        cardWidth: 68,
        cardHeight: 58,
        arrowRatio: 0.64,
        colors: DARK_COLORS,
      }),
    );
    expect(html).toContain('data-lane-glyph="fork-both"');
    expect(html).toContain('viewBox="0 0 30.72 24"');
    expect(html).toContain('公交');
  });

  it('keeps portrait gauge and bottom capsules strictly non-overlapping under iPhone safe areas', () => {
    // Typical iPhone 15 Pro portrait (390x844 minus 59px top + 34px bottom safe area + 28px padding = 723px)
    const iphone = computePortraitCruiseGeometry(390, 723);
    expect(iphone.gaugeTop + iphone.portraitGauge + iphone.belowHeight).toBeLessThanOrEqual(723);
    expect(iphone.belowHeight).toBeGreaterThan(180);

    // Compact iPhone SE / split viewport content height
    const compact = computePortraitCruiseGeometry(375, 560);
    expect(compact.gaugeTop + compact.portraitGauge + compact.belowHeight).toBeLessThanOrEqual(560);
    expect(compact.portraitGauge).toBeLessThanOrEqual(296);
  });

  it('computes 160 km/h gauge angles (80 km/h = 180 deg) and converges GaugeSpring cleanly', () => {
    expect(speedGaugeAngleDeg(0)).toBe(45);
    expect(speedGaugeAngleDeg(80)).toBe(180);
    expect(speedGaugeAngleDeg(160)).toBe(315);

    let x = 0;
    let v = 0;
    for (let i = 0; i < 180; i++) {
      const next = stepSpring(x, v, 0.5, SLM_MOTION.gaugeSpring, 1 / 60);
      x = next.value;
      v = next.velocity;
    }
    expect(x).toBeCloseTo(0.5, 3);

    expect(computeSeverePulseAlpha(0, false)).toBeCloseTo(1.0, 3);
    expect(computeSeverePulseAlpha(900, false)).toBeCloseTo(0.56, 3);
    expect(computeSeverePulseAlpha(900, true)).toBe(1.0);
    expect(lerpHexColor('#000000', '#FFFFFF', 0.5)).toBe('rgb(128, 128, 128)');
  });
});
