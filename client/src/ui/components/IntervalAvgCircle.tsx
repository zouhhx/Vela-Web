import { useEffect, useRef } from 'react';
import type { OverSpeedState } from '../../domain/models';
import {
  SLM_MOTION,
  type SlmColors,
  computeSeverePulseAlpha,
  lerpHexColor,
  prefersReducedMotion,
  stepSpring,
} from '../theme/tokens';

export interface IntervalAvgCircleProps {
  avgKmh: number;
  state: OverSpeedState;
  limit: number | null;
  diameter?: number;
  colors: SlmColors;
}

/**
 * 1:1 port of Android IntervalAvgCircle.kt:
 * Full 360-deg ring starting at -90 deg, on-demand GaugeSpring sweep & synced severe pulse.
 */
export function IntervalAvgCircle({
  avgKmh,
  state,
  limit,
  diameter = 128,
  colors,
}: IntervalAvgCircleProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const numberRef = useRef<HTMLDivElement | null>(null);
  const wakeRef = useRef<(() => void) | null>(null);

  const over = state === 'OVER' || state === 'SEVERE';
  const severe = state === 'SEVERE';
  const targetFrac =
    limit !== null && limit > 0 ? Math.max(0, Math.min(1, avgKmh / (limit * 1.2))) : 0;

  const animRef = useRef({
    targetFrac,
    frac: targetFrac,
    vel: 0,
    targetOver: over ? 1 : 0,
    overT: over ? 1 : 0,
    severe,
    diameter,
    colors,
  });

  useEffect(() => {
    const a = animRef.current;
    a.targetFrac = targetFrac;
    a.targetOver = over ? 1 : 0;
    a.severe = severe;
    a.diameter = diameter;
    a.colors = colors;
    if (prefersReducedMotion()) {
      a.frac = targetFrac;
      a.vel = 0;
      a.overT = a.targetOver;
    }
    wakeRef.current?.();
  }, [targetFrac, over, severe, diameter, colors]);

  useEffect(() => {
    let rafId: number | null = null;
    let lastTs = performance.now();

    const draw = (now: number) => {
      rafId = null;
      const dtSec = Math.max(0, Math.min(0.05, (now - lastTs) / 1000));
      lastTs = now;
      const a = animRef.current;
      const reduced = prefersReducedMotion();
      let fracSettled = true;
      let overSettled = true;

      if (!reduced) {
        const res = stepSpring(a.frac, a.vel, a.targetFrac, SLM_MOTION.gaugeSpring, dtSec);
        a.frac = res.value;
        a.vel = res.velocity;
        fracSettled = res.settled;

        const step = dtSec / (SLM_MOTION.fadeInMs / 1000);
        if (a.overT < a.targetOver) a.overT = Math.min(a.targetOver, a.overT + step);
        else if (a.overT > a.targetOver) a.overT = Math.max(a.targetOver, a.overT - step);
        overSettled = Math.abs(a.overT - a.targetOver) < 1e-4;
      }

      const pulse = a.severe ? computeSeverePulseAlpha(now, reduced) : 1.0;
      if (numberRef.current) {
        numberRef.current.style.opacity = String(pulse);
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = Math.min(window.devicePixelRatio || 1, 3);
        const px = Math.round(a.diameter * dpr);
        if (canvas.width !== px || canvas.height !== px) {
          canvas.width = px;
          canvas.height = px;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.save();
          ctx.scale(dpr, dpr);
          ctx.clearRect(0, 0, a.diameter, a.diameter);

          const stroke = a.diameter * 0.0667;
          const cx = a.diameter / 2;
          const cy = a.diameter / 2;
          const r = (a.diameter - stroke) / 2;

          ctx.beginPath();
          ctx.arc(cx, cy, r, -Math.PI / 2, Math.PI * 1.5, false);
          ctx.strokeStyle = a.colors.gaugeTrack;
          ctx.lineWidth = stroke;
          ctx.stroke();

          if (a.frac > 0.001) {
            ctx.beginPath();
            ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * a.frac, false);
            ctx.strokeStyle = lerpHexColor(a.colors.accent, a.colors.red, a.overT);
            ctx.globalAlpha = pulse;
            ctx.lineWidth = stroke;
            ctx.lineCap = 'round';
            ctx.stroke();
          }
          ctx.restore();
        }
      }

      if ((!reduced && a.severe) || !fracSettled || !overSettled) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    const wake = () => {
      if (rafId !== null) return;
      lastTs = performance.now();
      rafId = window.requestAnimationFrame(draw);
    };

    wakeRef.current = wake;
    wake();
    return () => {
      wakeRef.current = null;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, []);

  const numSize = Math.round(diameter * 0.3);
  const labelSize = Math.max(11, Math.round(diameter * 0.088));

  return (
    <div
      className="slm-capsule-enter"
      style={{
        position: 'relative',
        width: `${diameter}px`,
        height: `${diameter}px`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
    >
      <canvas
        ref={canvasRef}
        style={{
          position: 'absolute',
          inset: 0,
          width: `${diameter}px`,
          height: `${diameter}px`,
          pointerEvents: 'none',
        }}
      />
      <div
        style={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
        }}
      >
        <div
          ref={numberRef}
          className="slm-tabular"
          style={{
            fontSize: `${numSize}px`,
            lineHeight: 0.95,
            fontWeight: 300,
            letterSpacing: '-0.04em',
            color: over ? colors.red : colors.text,
            transition: 'color 240ms ease',
            whiteSpace: 'nowrap',
          }}
        >
          {avgKmh}
        </div>
        <div
          style={{
            marginTop: '4px',
            fontSize: `${labelSize}px`,
            lineHeight: 1.1,
            fontWeight: 500,
            color: colors.muted,
            whiteSpace: 'nowrap',
          }}
        >
          区间平均
        </div>
      </div>
    </div>
  );
}
