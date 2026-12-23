import { useEffect, useRef, useState } from 'react';
import type { CruiseUiState } from '../../domain/cruiseUiState';
import { CameraCapsule } from '../components/CameraCapsule';
import { IntervalAvgCircle } from '../components/IntervalAvgCircle';
import { LaneGuide } from '../components/LaneGuide';
import { GaugeWithSign } from '../components/LimitSign';
import { TrafficLightCapsule } from '../components/TrafficLightCapsule';
import type { SlmColors } from '../theme/tokens';
import {
  computePortraitCruiseGeometry,
  resolveCruiseLowerMetrics,
} from './CruiseLayoutMetrics';

export interface CruiseContentProps {
  state: CruiseUiState;
  colors: SlmColors;
  visible?: boolean;
}

/**
 * 1:1 port of Android CruiseContent (CruiseScreen.kt):
 * - Portrait: SpeedGauge anchored at fixed screen center (never pushed up by bottom capsules);
 *   secondary capsules stack bottom-up with 3-tier responsive sizing and readability floors.
 * - Landscape: Gauge + optional IntervalAvgCircle centered above compact capsules.
 */
export function CruiseContent({ state, colors, visible = true }: CruiseContentProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({
    width: 390,
    height: 844,
    contentWidth: 390,
    contentHeight: 816,
  });

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const style = window.getComputedStyle(el);
        const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
        const padY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
        setSize({
          width: rect.width,
          height: rect.height,
          contentWidth: Math.max(0, rect.width - padX),
          contentHeight: Math.max(0, rect.height - padY),
        });
      }
    };
    update();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      window.addEventListener('resize', update);
      return () => {
        ro.disconnect();
        window.removeEventListener('resize', update);
      };
    }
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  const landscape = size.width > size.height;
  const showAvg = state.interval.phase === 'INSIDE' && state.intervalAvgVisible;
  const hasLanes = state.lanes.length > 0;
  const hasTrafficLight =
    state.trafficLight !== null &&
    state.trafficLight.distanceM <= 300.0 &&
    (state.trafficLight.phases.length > 0 || state.trafficLight.directions.length > 0);
  const multiDirLight = (state.trafficLight?.directions.length ?? 0) > 1;

  if (landscape) {
    const gaugeSize = Math.min(200, Math.max(164, size.contentHeight * 0.52));
    const avgSize = Math.round(gaugeSize * 0.58);
    const signSize = Math.round(gaugeSize * 0.311);

    return (
      <div
        ref={hostRef}
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          paddingTop: 'calc(env(safe-area-inset-top, 0px) + 10px)',
          paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 10px)',
          paddingLeft: 'calc(env(safe-area-inset-left, 0px) + 18px)',
          paddingRight: 'calc(env(safe-area-inset-right, 0px) + 18px)',
        }}
      >
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '26px',
          }}
        >
          <GaugeWithSign
            speedKmh={state.speedKmh}
            overSpeed={state.overSpeed}
            hasSpeed={state.showSpeed}
            limit={state.limit}
            gaugeSize={gaugeSize}
            signSize={signSize}
            safePad={14}
            colors={colors}
            visible={visible}
          />
          {showAvg && (
            <IntervalAvgCircle
              avgKmh={Math.round(state.interval.avgKmh)}
              state={state.intervalAvg}
              limit={state.intervalLimit}
              diameter={avgSize}
              colors={colors}
              visible={visible}
            />
          )}
        </div>
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            width: '100%',
          }}
        >
          <LaneGuide
            lanes={state.lanes}
            cardWidth={48}
            cardHeight={42}
            arrowRatio={0.64}
            compact
            colors={colors}
          />
          <CameraCapsule
            visible={state.cameraAhead}
            cameraType={state.cameraType}
            distText={state.cameraDistText}
            label={state.cameraLabel}
            limit={state.cameraLimit}
            compact
            colors={colors}
          />
          <TrafficLightCapsule info={state.trafficLight} compact active={visible} colors={colors} />
        </div>
      </div>
    );
  }

  // Portrait fixed-anchor layout matching CruiseScreen.kt inside safe-area-excluded content box
  const verticalPad = 14;
  const {
    portraitGauge,
    portraitSign,
    signSafePad,
    gaugeTop,
    belowHeight,
  } = computePortraitCruiseGeometry(size.contentWidth, size.contentHeight);

  const metrics = resolveCruiseLowerMetrics({
    belowHeight,
    showAvg,
    hasLanes,
    hasCamera: state.cameraAhead,
    hasTrafficLight,
    multiDirLight,
  });

  return (
    <div
      ref={hostRef}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        paddingTop: `calc(env(safe-area-inset-top, 0px) + ${verticalPad}px)`,
        paddingBottom: `calc(env(safe-area-inset-bottom, 0px) + ${verticalPad}px)`,
      }}
    >
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
        }}
      >
        {/* Fixed-position SpeedGauge + dynamic LimitSign */}
        <div
          style={{
            position: 'absolute',
            top: `${Math.max(0, gaugeTop - signSafePad)}px`,
            left: 0,
            right: 0,
            display: 'flex',
            justifyContent: 'center',
          }}
        >
          <GaugeWithSign
            speedKmh={state.speedKmh}
            overSpeed={state.overSpeed}
            hasSpeed={state.showSpeed}
            limit={state.limit}
            gaugeSize={portraitGauge}
            signSize={portraitSign}
            safePad={signSafePad}
            colors={colors}
            visible={visible}
          />
        </div>

        {/* Bottom-anchored secondary capsules */}
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            height: `${belowHeight}px`,
            padding: '0 18px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'flex-end',
          }}
        >
          {showAvg && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '14px',
              }}
            >
              <IntervalAvgCircle
                avgKmh={Math.round(state.interval.avgKmh)}
                state={state.intervalAvg}
                limit={state.intervalLimit}
                diameter={metrics.avgDiameter}
                colors={colors}
                visible={visible}
              />
              {metrics.pairAvgAndLight && (
                <TrafficLightCapsule
                  info={state.trafficLight}
                  compact
                  fromTop
                  active={visible}
                  colors={colors}
                />
              )}
            </div>
          )}

          <LaneGuide
            lanes={state.lanes}
            cardWidth={metrics.laneCardWidth}
            cardHeight={metrics.laneCardHeight}
            arrowRatio={metrics.laneArrowRatio}
            compact={metrics.compactCapsules}
            colors={colors}
          />

          <CameraCapsule
            visible={state.cameraAhead}
            cameraType={state.cameraType}
            distText={state.cameraDistText}
            label={state.cameraLabel}
            limit={state.cameraLimit}
            compact={metrics.compactCapsules}
            spacious={metrics.spaciousCapsules}
            colors={colors}
          />

          {!metrics.pairAvgAndLight && (
            <TrafficLightCapsule
              info={state.trafficLight}
              compact={metrics.compactCapsules}
              spacious={metrics.spaciousCapsules}
              active={visible}
              colors={colors}
            />
          )}
        </div>
      </div>
    </div>
  );
}
