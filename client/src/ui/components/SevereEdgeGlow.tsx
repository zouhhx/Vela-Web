import { useEffect, useMemo, useRef } from 'react';
import {
  SLM_MOTION,
  type SlmColors,
  computeSeverePulseAlpha,
  hexWithAlpha,
  prefersReducedMotion,
} from '../theme/tokens';

export interface SevereEdgeGlowProps {
  active: boolean;
  colors: SlmColors;
}

/**
 * 1:1 port of Android SevereEdgeGlow.kt:
 * Full-screen four-edge severe overspeed warning glow + crisp 2.5px border.
 * Pure GPU-composited static gradients + border; rAF updates ONLY layer opacity
 * (zero per-frame canvas repaints, locked 120 Hz, 0 CPU/GPU when idle, 100% touch-transparent).
 */
export function SevereEdgeGlow({ active, colors }: SevereEdgeGlowProps) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef({ active, vis: active ? 1 : 0 });
  const startLoopRef = useRef<(() => void) | null>(null);

  const layerStyles = useMemo(() => {
    const edgeColor = hexWithAlpha(colors.red, 0.44);
    const transparent = hexWithAlpha(colors.red, 0);
    const strokeColor = hexWithAlpha(colors.red, 0.72);
    const band = 'min(28px, 25vmin)';
    return {
      backgroundImage: [
        `linear-gradient(to bottom, ${edgeColor} 0%, ${transparent} ${band})`,
        `linear-gradient(to top, ${edgeColor} 0%, ${transparent} ${band})`,
        `linear-gradient(to right, ${edgeColor} 0%, ${transparent} ${band})`,
        `linear-gradient(to left, ${edgeColor} 0%, ${transparent} ${band})`,
      ].join(', '),
      boxShadow: `inset 0 0 0 2.5px ${strokeColor}`,
    };
  }, [colors.red]);

  useEffect(() => {
    stateRef.current.active = active;
    if (prefersReducedMotion()) {
      stateRef.current.vis = active ? 1 : 0;
    }
    startLoopRef.current?.();
  }, [active]);

  useEffect(() => {
    let rafId: number | null = null;
    let lastTs = performance.now();

    const step = (now: number) => {
      rafId = null;
      const dtMs = Math.max(0, Math.min(50, now - lastTs));
      lastTs = now;
      const s = stateRef.current;
      const reduced = prefersReducedMotion();

      if (!reduced) {
        if (s.active && s.vis < 1) {
          s.vis = Math.min(1, s.vis + dtMs / SLM_MOTION.fadeInMs);
        } else if (!s.active && s.vis > 0) {
          s.vis = Math.max(0, s.vis - dtMs / SLM_MOTION.fadeOutMs);
        }
      } else {
        s.vis = s.active ? 1 : 0;
      }

      const el = layerRef.current;
      if (el) {
        if (s.vis > 0.001) {
          const pulse = computeSeverePulseAlpha(now, reduced);
          el.style.visibility = 'visible';
          el.style.opacity = (pulse * s.vis).toFixed(4);
        } else {
          el.style.opacity = '0';
          el.style.visibility = 'hidden';
        }
      }

      const keepRunning =
        (s.active && !reduced) ||
        (!s.active && s.vis > 0.001) ||
        (s.active && s.vis < 0.999);
      if (keepRunning) {
        rafId = window.requestAnimationFrame(step);
      }
    };

    const startLoop = () => {
      if (rafId !== null) return;
      lastTs = performance.now();
      rafId = window.requestAnimationFrame(step);
    };

    startLoopRef.current = startLoop;
    startLoop();

    return () => {
      startLoopRef.current = null;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div
      ref={layerRef}
      aria-hidden="true"
      data-testid="severe-edge-glow"
      data-active={active ? 'true' : 'false'}
      style={{
        position: 'fixed',
        inset: 0,
        pointerEvents: 'none',
        zIndex: 40,
        opacity: 0,
        visibility: 'hidden',
        willChange: 'opacity',
        contain: 'strict',
        backgroundRepeat: 'no-repeat',
        ...layerStyles,
      }}
    />
  );
}
