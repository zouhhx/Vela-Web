import { useEffect, useState } from 'react';
import type {
  TrafficLightFlow,
  TrafficLightInfo,
  TrafficLightState,
} from '../../domain/models';
import { TrafficLightResolver } from '../../domain/trafficLightResolver';
import type { SlmColors } from '../theme/tokens';

interface LightRow {
  flow: TrafficLightFlow | null;
  state: TrafficLightState;
  seconds: number | null;
}

const FLOW_ORDER: Record<TrafficLightFlow, number> = {
  STRAIGHT: 0,
  LEFT: 1,
  RIGHT: 2,
  UTURN: 3,
  OTHER: 4,
};

function resolveLightRows(info: TrafficLightInfo | null, nowMs: number): LightRow[] {
  if (!info || info.distanceM > 300.0) return [];
  if (info.directions.length > 0) {
    const sorted = [...info.directions].sort((a, b) => FLOW_ORDER[a.flow] - FLOW_ORDER[b.flow]);
    const rows: LightRow[] = [];
    for (const dir of sorted) {
      const reading = TrafficLightResolver.resolveDirection(dir, info.timestampMs, nowMs);
      if (!reading || reading.state === 'OFF' || reading.state === 'UNKNOWN') continue;
      rows.push({ flow: dir.flow, state: reading.state, seconds: reading.seconds });
    }
    return rows;
  }
  const reading = TrafficLightResolver.resolve(info, nowMs);
  if (!reading || reading.state === 'OFF' || reading.state === 'UNKNOWN') return [];
  return [{ flow: null, state: reading.state, seconds: reading.seconds }];
}

function FlowGlyph({ flow, color, size }: { flow: TrafficLightFlow; color: string; size: number }) {
  const label =
    flow === 'STRAIGHT'
      ? '直行'
      : flow === 'LEFT'
        ? '左转'
        : flow === 'RIGHT'
          ? '右转'
          : flow === 'UTURN'
            ? '掉头'
            : '其他方向';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      role="img"
      aria-label={label}
      style={{ flexShrink: 0 }}
    >
      {flow === 'STRAIGHT' && (
        <>
          <line x1="12" y1="20.6" x2="12" y2="4.3" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
          <line x1="12" y1="4.3" x2="7.2" y2="9.6" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
          <line x1="12" y1="4.3" x2="16.8" y2="9.6" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
        </>
      )}
      {flow === 'LEFT' && (
        <>
          <line x1="21.1" y1="12" x2="3.8" y2="12" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
          <line x1="3.8" y1="12" x2="9.1" y2="6.7" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
          <line x1="3.8" y1="12" x2="9.1" y2="17.3" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
        </>
      )}
      {flow === 'RIGHT' && (
        <>
          <line x1="2.9" y1="12" x2="20.2" y2="12" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
          <line x1="20.2" y1="12" x2="14.9" y2="6.7" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
          <line x1="20.2" y1="12" x2="14.9" y2="17.3" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
        </>
      )}
      {flow === 'UTURN' && (
        <>
          <line x1="17.3" y1="20.6" x2="17.3" y2="10.1" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
          <line x1="17.3" y1="10.1" x2="8.2" y2="10.1" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
          <line x1="8.2" y1="10.1" x2="8.2" y2="16.8" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
          <line x1="8.2" y1="16.8" x2="4.3" y2="13.0" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
          <line x1="8.2" y1="16.8" x2="12.0" y2="13.0" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
        </>
      )}
      {flow === 'OTHER' && <circle cx="12" cy="12" r="3" fill={color} />}
    </svg>
  );
}

export interface TrafficLightCapsuleProps {
  info: TrafficLightInfo | null;
  compact?: boolean;
  spacious?: boolean;
  fromTop?: boolean;
  active?: boolean;
  colors: SlmColors;
}

export function shouldTrafficLightTick(info: TrafficLightInfo | null, active: boolean): boolean {
  return active && info !== null && info.distanceM <= 300.0;
}

/**
 * 1:1 port of Android TrafficLightCapsule.kt.
 * Pauses its 250ms wall-clock ticker and flashing animation when `active` is false
 * without clearing resolved rows, then refreshes immediately on becoming active.
 */
export function TrafficLightCapsule({
  info,
  compact = false,
  spacious = false,
  fromTop = false,
  active = true,
  colors,
}: TrafficLightCapsuleProps) {
  const inRange = info !== null && info.distanceM <= 300.0;
  const shouldTick = shouldTrafficLightTick(info, active);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!shouldTick) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [info, shouldTick]);

  const rows = inRange ? resolveLightRows(info, nowMs) : [];
  if (rows.length === 0) return null;

  const isMulti = rows.length > 1;
  const padH = compact ? 13 : spacious ? 18 : 16;
  const padV = compact ? 8 : spacious ? 11 : 10;
  const dotSize = compact ? 10 : spacious ? 14 : 13;
  const gap = compact ? 5 : spacious ? 7 : 6;
  const flowSize = compact ? 11 : spacious ? 15 : 14;
  const secSize = compact ? 15 : spacious ? 20 : 18;
  const unlitBg =
    colors.text === '#FFFFFF' ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.12)';
  const flowColor =
    colors.text === '#FFFFFF' ? 'rgba(255, 255, 255, 0.66)' : 'rgba(0, 0, 0, 0.66)';

  return (
    <div
      className="slm-capsule-enter slm-floating-card-strong"
      style={{
        marginTop: fromTop ? 0 : `${compact ? 8 : 10}px`,
        borderRadius: isMulti ? '20px' : '999px',
        padding: `${padV}px ${padH}px`,
        display: 'inline-flex',
        flexDirection: 'column',
        gap: isMulti ? '5px' : '0px',
      }}
    >
      {rows.map((row, idx) => {
        const isFlashing = row.state === 'FLASHING_YELLOW';
        const stateText =
          row.state === 'RED'
            ? '红'
            : row.state === 'YELLOW'
              ? '黄'
              : row.state === 'FLASHING_YELLOW'
                ? '黄闪'
                : row.state === 'GREEN'
                  ? '绿'
                  : '';
        const stateColor =
          row.state === 'RED'
            ? colors.red
            : row.state === 'YELLOW' || row.state === 'FLASHING_YELLOW'
              ? colors.amber
              : row.state === 'GREEN'
                ? colors.green
                : colors.muted;

        return (
          <div
            key={`${row.flow ?? 'single'}-${idx}`}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: `${gap}px`,
            }}
          >
            {row.flow !== null && (
              <span style={{ display: 'inline-flex', marginRight: `${compact ? 1 : 2}px` }}>
                <FlowGlyph flow={row.flow} color={flowColor} size={flowSize} />
              </span>
            )}
            <span
              style={{
                width: `${dotSize}px`,
                height: `${dotSize}px`,
                borderRadius: '50%',
                backgroundColor: row.state === 'RED' ? colors.red : unlitBg,
                flexShrink: 0,
              }}
            />
            <span
              className={active && isFlashing ? 'slm-flashing-yellow' : undefined}
              style={{
                width: `${dotSize}px`,
                height: `${dotSize}px`,
                borderRadius: '50%',
                backgroundColor:
                  row.state === 'YELLOW' || isFlashing ? colors.amber : unlitBg,
                flexShrink: 0,
              }}
            />
            <span
              style={{
                width: `${dotSize}px`,
                height: `${dotSize}px`,
                borderRadius: '50%',
                backgroundColor: row.state === 'GREEN' ? colors.green : unlitBg,
                flexShrink: 0,
              }}
            />
            {stateText && (
              <span
                className={active && isFlashing ? 'slm-flashing-yellow' : undefined}
                style={{
                  marginLeft: `${compact ? 1 : 2}px`,
                  fontSize: '11px',
                  lineHeight: '14px',
                  fontWeight: 600,
                  color: stateColor,
                  whiteSpace: 'nowrap',
                }}
              >
                {stateText}
              </span>
            )}
            {!isFlashing && row.seconds !== null && row.seconds > 0 && (
              <span
                className="slm-tabular"
                style={{
                  marginLeft: `${compact ? 2 : 3}px`,
                  fontSize: `${secSize}px`,
                  lineHeight: 1.1,
                  fontWeight: 600,
                  color: colors.text,
                  whiteSpace: 'nowrap',
                }}
              >
                {row.seconds}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
