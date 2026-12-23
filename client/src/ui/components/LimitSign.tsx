import { useEffect, useRef, useState } from 'react';
import type { OverSpeedState } from '../../domain/models';
import {
  SLM_MOTION,
  type SlmColors,
  prefersReducedMotion,
  speedGaugeAngleDeg,
  stepSpring,
} from '../theme/tokens';
import { SpeedGauge } from './SpeedGauge';

function ringWidthFor(size: number): number {
  return Math.max(2.5, size * 0.108 + 0.4);
}

export interface LimitSignProps {
  limit: number | null;
  size?: number;
  colors: SlmColors;
}

/**
 * 1:1 port of Android LimitSign.kt / MiniLimitSign.
 * Theme-invariant white face + signInk numeral + red ring.
 */
export function LimitSign({ limit, size = 72, colors }: LimitSignProps) {
  const valid = limit !== null && limit > 0;
  const [pulse, setPulse] = useState(false);
  const prevLimitRef = useRef<number | null>(limit);

  useEffect(() => {
    if (valid && prevLimitRef.current !== null && prevLimitRef.current !== limit) {
      if (!prefersReducedMotion()) {
        setPulse(true);
        const timer = window.setTimeout(() => setPulse(false), 180);
        prevLimitRef.current = limit;
        return () => window.clearTimeout(timer);
      }
    }
    if (valid) prevLimitRef.current = limit;
  }, [limit, valid]);

  if (!valid) return null;

  const border = ringWidthFor(size);
  const fontSize = Math.round(size * (limit >= 100 ? 0.36 : 0.43));

  return (
    <div
      className="slm-tabular"
      style={{
        width: `${size}px`,
        height: `${size}px`,
        borderRadius: '50%',
        backgroundColor: '#FFFFFF',
        border: `${border}px solid ${colors.sign}`,
        boxShadow: '0 1px 3px rgba(0, 0, 0, 0.14)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: colors.signInk,
        fontSize: `${fontSize}px`,
        lineHeight: 1,
        fontWeight: 700,
        flexShrink: 0,
        transform: pulse ? 'scale(1.06)' : 'scale(1)',
        transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
      }}
    >
      {limit}
    </div>
  );
}

export function MiniLimitSign({ limit, size = 40, colors }: LimitSignProps) {
  return <LimitSign limit={limit} size={size} colors={colors} />;
}

export interface GaugeWithSignProps {
  speedKmh: number;
  overSpeed: OverSpeedState;
  hasSpeed: boolean;
  limit: number | null;
  gaugeSize: number;
  signSize: number;
  safePad?: number;
  colors: SlmColors;
  visible?: boolean;
}

/**
 * 1:1 port of Android GaugeWithSign (CruiseScreen.kt):
 * Positions LimitSign along the 160 km/h arc with on-demand rAF spring transitions.
 */
export function GaugeWithSign({
  speedKmh,
  overSpeed,
  hasSpeed,
  limit,
  gaugeSize,
  signSize,
  safePad = 18,
  colors,
  visible = true,
}: GaugeWithSignProps) {
  const signWrapRef = useRef<HTMLDivElement | null>(null);
  const wakeRef = useRef<(() => void) | null>(null);
  const sleepRef = useRef<(() => void) | null>(null);
  const syncPosRef = useRef<(() => void) | null>(null);
  const lastValidLimitRef = useRef<number>(limit && limit > 0 ? limit : 80);
  if (limit && limit > 0) {
    lastValidLimitRef.current = limit;
  }

  const targetAngle = speedGaugeAngleDeg(lastValidLimitRef.current);
  const animRef = useRef({
    angle: targetAngle,
    vel: 0,
    targetAngle,
    gaugeSize,
    signSize,
    visible,
  });

  useEffect(() => {
    animRef.current.targetAngle = targetAngle;
    animRef.current.gaugeSize = gaugeSize;
    animRef.current.signSize = signSize;
    animRef.current.visible = visible;
    if (prefersReducedMotion() || !visible) {
      animRef.current.angle = targetAngle;
      animRef.current.vel = 0;
    }
    if (visible) {
      syncPosRef.current?.();
      wakeRef.current?.();
    } else {
      sleepRef.current?.();
    }
  }, [targetAngle, gaugeSize, signSize, visible]);

  useEffect(() => {
    let rafId: number | null = null;
    let lastTs = performance.now();

    const applyTransform = () => {
      const el = signWrapRef.current;
      if (!el) return;
      const a = animRef.current;
      const arcCenterRadius = a.gaugeSize * 0.47975;
      const orbitRadius = Math.max(0, arcCenterRadius - a.signSize * 0.2);
      const rad = (a.angle * Math.PI) / 180;
      const offsetX = orbitRadius * Math.cos(rad);
      const offsetY = orbitRadius * Math.sin(rad);
      el.style.transform = `translate3d(${offsetX.toFixed(2)}px, ${offsetY.toFixed(2)}px, 0)`;
    };

    const tick = (now: number) => {
      rafId = null;
      const a = animRef.current;
      if (!a.visible) return;
      const dtSec = Math.max(0, Math.min(0.05, (now - lastTs) / 1000));
      lastTs = now;
      let settled = true;
      if (!prefersReducedMotion()) {
        const res = stepSpring(a.angle, a.vel, a.targetAngle, SLM_MOTION.gaugeSpring, dtSec);
        a.angle = res.value;
        a.vel = res.velocity;
        settled = res.settled;
      }
      applyTransform();
      if (a.visible && !settled) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const sleep = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const wake = () => {
      if (!animRef.current.visible || rafId !== null) return;
      lastTs = performance.now();
      rafId = window.requestAnimationFrame(tick);
    };

    syncPosRef.current = applyTransform;
    wakeRef.current = wake;
    sleepRef.current = sleep;
    applyTransform();
    if (animRef.current.visible) {
      wake();
    }
    return () => {
      syncPosRef.current = null;
      wakeRef.current = null;
      sleepRef.current = null;
      sleep();
    };
  }, []);

  return (
    <div
      style={{
        position: 'relative',
        padding: `${safePad}px`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <SpeedGauge
        speedKmh={speedKmh}
        overSpeed={overSpeed}
        hasSpeed={hasSpeed}
        diameter={gaugeSize}
        colors={colors}
        visible={visible}
      />
      <div
        ref={signWrapRef}
        style={{
          position: 'absolute',
          left: '50%',
          top: '50%',
          marginLeft: `${-signSize / 2}px`,
          marginTop: `${-signSize / 2}px`,
          pointerEvents: 'none',
          willChange: 'transform',
        }}
      >
        <LimitSign limit={limit} size={signSize} colors={colors} />
      </div>
    </div>
  );
}
