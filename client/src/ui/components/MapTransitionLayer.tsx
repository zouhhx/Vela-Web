import { useEffect, useMemo, useRef, useState } from 'react';
import type { CruiseUiState } from '../../domain/cruiseUiState';
import { type GpsSample, gpsHasPosition } from '../../domain/models';
import {
  buildExternalNavOptions,
  detectNavPlatform,
  launchExternalNav,
} from '../../services/externalNav';
import { CruiseContent } from '../screens/CruiseContent';
import {
  SLM_MOTION,
  type SlmColors,
  hexWithAlpha,
  prefersReducedMotion,
} from '../theme/tokens';
import { AMapView } from './AMapView';
import { BaiduMapView } from './BaiduMapView';
import { CAMERA_FOLLOW_MOVING_SPEED_MPS } from './browseMapCameraFollower';
import { MiniLimitSign } from './LimitSign';
import { MapBackdrop } from './MapBackdrop';
import { SettingsButton, SlmDialog } from './SlmControls';
import { TrafficLightCapsule } from './TrafficLightCapsule';

export type ActiveMapEngine = 'loading' | 'amap' | 'baidu' | 'backdrop';

/**
 * Deterministic map engine selector:
 * - While `/api/config` is still in flight (and no local map AK override exists), keep a clean
 *   page background instead of flashing decorative `MapBackdrop`.
 * - Prefer AMap JS API 2.0 when configured and healthy; fall back to Baidu BMapGL if available;
 *   fall back to geometric `MapBackdrop` if unconfigured or all SDKs fail to load.
 */
export function selectMapEngine(params: {
  configLoading: boolean;
  amapConfigured: boolean;
  amapJsKey: string;
  amapFailed: boolean;
  browserMapAk: string;
  baiduFailed: boolean;
}): ActiveMapEngine {
  const { configLoading, amapConfigured, amapJsKey, amapFailed, browserMapAk, baiduFailed } = params;
  if (configLoading) return 'loading';
  if (amapConfigured && amapJsKey.trim().length > 0 && !amapFailed) return 'amap';
  if (browserMapAk.trim().length > 0 && !baiduFailed) return 'baidu';
  return 'backdrop';
}

export function resolveMapLayerActivity(params: {
  shellVisible: boolean;
  mapExpanded: boolean;
  mapSettled: boolean;
}): { cruiseVisible: boolean; mapChromeActive: boolean } {
  const { shellVisible, mapExpanded, mapSettled } = params;
  if (!shellVisible) {
    return { cruiseVisible: false, mapChromeActive: false };
  }
  return {
    cruiseVisible: !mapExpanded || !mapSettled,
    mapChromeActive: mapExpanded,
  };
}

export interface MapTransitionLayerProps {
  cruiseState: CruiseUiState;
  gpsSample: GpsSample;
  amapJsKey: string;
  amapConfigured: boolean;
  browserMapAk: string;
  configLoading?: boolean;
  shellVisible?: boolean;
  darkMap: boolean;
  trafficEnabled: boolean;
  mapExpanded: boolean;
  colors: SlmColors;
  onExpandMap: () => void;
  onCollapseMap: () => void;
  onToggleTraffic: () => void;
  onOpenSettings: () => void;
}

/**
 * Pure-GPU transform state for the static feathered corner curtains and inner map layer.
 * Zero per-frame mask-image repaints: static gradients rasterize once, and animation
 * mutates ONLY compositor-friendly `translate3d` and `opacity` for 120 Hz fluidity.
 */
export function computeMapRevealTransforms(progress: number, landscape: boolean): {
  mapTransform: string;
  leftCurtainTransform: string;
  bottomCurtainTransform: string;
  curtainOpacity: number;
} {
  const p = Math.max(0, Math.min(1, progress));
  const a = 1 - p;
  if (a <= 0.0005) {
    return {
      mapTransform: 'translate3d(0%, 0%, 0)',
      leftCurtainTransform: landscape ? 'translate3d(-73%, 0, 0)' : 'translate3d(-82%, 0, 0)',
      bottomCurtainTransform: 'translate3d(0, 74%, 0)',
      curtainOpacity: 0,
    };
  }
  if (landscape) {
    return {
      mapTransform: `translate3d(${(25 * a).toFixed(3)}%, 0, 0)`,
      leftCurtainTransform: `translate3d(${(-73 * p).toFixed(3)}%, 0, 0)`,
      bottomCurtainTransform: 'translate3d(0, 100%, 0)',
      curtainOpacity: a,
    };
  }
  return {
    mapTransform: `translate3d(${(31 * a).toFixed(3)}%, ${(-31 * a).toFixed(3)}%, 0)`,
    leftCurtainTransform: `translate3d(${(-82 * p).toFixed(3)}%, 0, 0)`,
    bottomCurtainTransform: `translate3d(0, ${(74 * p).toFixed(3)}%, 0)`,
    curtainOpacity: a,
  };
}

export function MapTransitionLayer({
  cruiseState,
  gpsSample,
  amapJsKey,
  amapConfigured,
  browserMapAk,
  configLoading = false,
  shellVisible = true,
  darkMap,
  trafficEnabled,
  mapExpanded,
  colors,
  onExpandMap,
  onCollapseMap,
  onToggleTraffic,
  onOpenSettings,
}: MapTransitionLayerProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);

  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 390,
    height: typeof window !== 'undefined' ? window.innerHeight : 844,
  }));
  const [mapSettled, setMapSettled] = useState(mapExpanded);
  const [cornerPressed, setCornerPressed] = useState(false);
  const [recenterKey, setRecenterKey] = useState(0);
  const [showNavPicker, setShowNavPicker] = useState(false);
  const [amapFailed, setAmapFailed] = useState(false);
  const [baiduFailed, setBaiduFailed] = useState(false);

  useEffect(() => {
    setAmapFailed(false);
  }, [amapJsKey, amapConfigured]);

  useEffect(() => {
    setBaiduFailed(false);
  }, [browserMapAk]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const sync = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewport({ width: rect.width, height: rect.height });
      }
    };
    sync();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(sync);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', sync);
    return () => window.removeEventListener('resize', sync);
  }, []);

  const landscape = viewport.width > viewport.height;
  const reducedMotion = prefersReducedMotion();

  useEffect(() => {
    if (!mapExpanded) {
      setMapSettled(false);
      setShowNavPicker(false);
      setCornerPressed(false);
      return;
    }
    if (reducedMotion) {
      setMapSettled(true);
      return;
    }
    // Fallback timer in case onTransitionEnd is skipped (e.g., backgrounded tab)
    const timer = window.setTimeout(() => setMapSettled(true), 590);
    return () => window.clearTimeout(timer);
  }, [mapExpanded, reducedMotion]);

  const setCornerPressedSafe = (pressed: boolean) => {
    if (mapExpanded || reducedMotion) return;
    setCornerPressed(pressed);
  };

  const hasPosition = cruiseState.hasPosition && gpsHasPosition(gpsSample);
  const isMoving =
    gpsSample.hasSpeed &&
    Number.isFinite(gpsSample.speedMps) &&
    gpsSample.speedMps >= CAMERA_FOLLOW_MOVING_SPEED_MPS;

  const navPlatform = useMemo(() => detectNavPlatform(), []);
  const navOptions = useMemo(
    () =>
      buildExternalNavOptions(
        navPlatform,
        hasPosition ? { lat: gpsSample.latitude, lng: gpsSample.longitude } : null,
      ),
    [navPlatform, hasPosition, gpsSample.latitude, gpsSample.longitude],
  );

  const over = cruiseState.showSpeed && (cruiseState.overSpeed === 'OVER' || cruiseState.overSpeed === 'SEVERE');
  const hasValidLimit = cruiseState.limit !== null && cruiseState.limit > 0;
  const activeEngine = selectMapEngine({
    configLoading,
    amapConfigured,
    amapJsKey,
    amapFailed,
    browserMapAk,
    baiduFailed,
  });
  const { cruiseVisible, mapChromeActive } = resolveMapLayerActivity({
    shellVisible,
    mapExpanded,
    mapSettled,
  });
  const reveal = computeMapRevealTransforms(mapExpanded ? 1 : 0, landscape);

  const mapTransformTransition = reducedMotion
    ? 'none'
    : 'transform 560ms cubic-bezier(0.22, 1, 0.36, 1)';
  const curtainTransition = reducedMotion
    ? 'none'
    : 'transform 560ms cubic-bezier(0.22, 1, 0.36, 1), opacity 360ms cubic-bezier(0.22, 1, 0.36, 1)';
  const cruiseTransition = reducedMotion
    ? 'none'
    : mapExpanded
      ? 'transform 560ms cubic-bezier(0.22, 1, 0.36, 1), opacity 240ms ease-out'
      : 'transform 560ms cubic-bezier(0.22, 1, 0.36, 1), opacity 320ms cubic-bezier(0.22, 1, 0.36, 1)';
  const pressTransition = reducedMotion
    ? 'none'
    : 'transform 140ms cubic-bezier(0.2, 0.8, 0.2, 1)';

  const leftCurtainBg = useMemo(() => {
    const bg = colors.bg;
    const mid = hexWithAlpha(bg, 0.5);
    const clear = hexWithAlpha(bg, 0);
    if (landscape) {
      return `linear-gradient(to right, ${bg} 0%, ${bg} 50%, ${mid} 57%, ${clear} 71%, ${clear} 100%)`;
    }
    return `linear-gradient(to right, ${bg} 0%, ${bg} 62%, ${mid} 68%, ${clear} 80%, ${clear} 100%)`;
  }, [colors.bg, landscape]);

  const bottomCurtainBg = useMemo(() => {
    const bg = colors.bg;
    const mid = hexWithAlpha(bg, 0.5);
    const clear = hexWithAlpha(bg, 0);
    return `linear-gradient(to bottom, ${clear} 0%, ${clear} 28%, ${mid} 34%, ${bg} 40%, ${bg} 100%)`;
  }, [colors.bg]);

  return (
    <div
      ref={hostRef}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        backgroundColor: colors.bg,
        overflow: 'hidden',
      }}
    >
      {/* Full-viewport 100%x100% persistent map layer (zero CSS scale; pointer-events none when collapsed) */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          overflow: 'hidden',
          willChange: 'transform',
          transformOrigin: landscape ? '100% 50%' : '100% 0%',
          transform: !mapExpanded && cornerPressed ? 'scale(0.985)' : 'scale(1)',
          transition: pressTransition,
          pointerEvents: mapExpanded ? 'auto' : 'none',
          zIndex: 1,
        }}
      >
        <div
          onTransitionEnd={(e) => {
            if (e.target === e.currentTarget && e.propertyName === 'transform' && mapExpanded) {
              setMapSettled(true);
            }
          }}
          style={{
            position: 'absolute',
            inset: 0,
            willChange: 'transform',
            transform: reveal.mapTransform,
            transition: mapTransformTransition,
          }}
        >
          {activeEngine === 'loading' ? (
            <div style={{ position: 'absolute', inset: 0, backgroundColor: colors.bg }} />
          ) : activeEngine === 'amap' ? (
            <AMapView
              jsKey={amapJsKey}
              latitude={gpsSample.latitude}
              longitude={gpsSample.longitude}
              hasPosition={hasPosition}
              follow={cruiseState.showCruiseData}
              isMoving={isMoving}
              accuracyM={gpsSample.accuracyM}
              expanded={mapExpanded}
              interactive={mapSettled}
              visible={shellVisible}
              landscape={landscape}
              darkMap={darkMap}
              trafficEnabled={trafficEnabled}
              recenterKey={recenterKey}
              colors={colors}
              onLoadFailed={() => setAmapFailed(true)}
            />
          ) : activeEngine === 'baidu' ? (
            <BaiduMapView
              ak={browserMapAk}
              latitude={gpsSample.latitude}
              longitude={gpsSample.longitude}
              hasPosition={hasPosition}
              follow={cruiseState.showCruiseData}
              isMoving={isMoving}
              accuracyM={gpsSample.accuracyM}
              expanded={mapExpanded}
              interactive={mapSettled}
              visible={shellVisible}
              landscape={landscape}
              darkMap={darkMap}
              trafficEnabled={trafficEnabled}
              recenterKey={recenterKey}
              colors={colors}
              onLoadFailed={() => setBaiduFailed(true)}
            />
          ) : (
            <MapBackdrop colors={colors} landscape={landscape} />
          )}
        </div>
      </div>

      {/* Static pre-rasterized feathered curtains driven purely by compositor-thread CSS transitions */}
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          backgroundImage: leftCurtainBg,
          pointerEvents: 'none',
          willChange: 'transform, opacity',
          contain: 'strict',
          transform: reveal.leftCurtainTransform,
          opacity: reveal.curtainOpacity,
          transition: curtainTransition,
          zIndex: 5,
        }}
      />
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          backgroundImage: bottomCurtainBg,
          pointerEvents: 'none',
          willChange: 'transform, opacity',
          contain: 'strict',
          transform: reveal.bottomCurtainTransform,
          opacity: landscape ? 0 : reveal.curtainOpacity,
          transition: curtainTransition,
          zIndex: 5,
        }}
      />

      {/* Home Cruise Layer + top-right borderless map hit-box */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          zIndex: 10,
          pointerEvents: mapExpanded ? 'none' : 'auto',
          willChange: 'transform, opacity',
          opacity: mapExpanded ? 0 : 1,
          transform: mapExpanded ? 'scale(0.98)' : 'scale(1)',
          transition: cruiseTransition,
        }}
      >
        {landscape ? (
          <div style={{ display: 'flex', width: '100%', height: '100%' }}>
            <div style={{ width: '50%', height: '100%' }}>
              <CruiseContent state={cruiseState} colors={colors} visible={cruiseVisible} />
            </div>
            <div style={{ width: '50%', height: '100%' }} />
          </div>
        ) : (
          <CruiseContent state={cruiseState} colors={colors} visible={cruiseVisible} />
        )}

        {/* Tap corner map to expand (matches Android CruiseLayer 44%x36% portrait / 50%x100% landscape) */}
        <button
          type="button"
          aria-label="展开地图"
          onPointerDown={() => setCornerPressedSafe(true)}
          onPointerUp={() => setCornerPressedSafe(false)}
          onPointerCancel={() => setCornerPressedSafe(false)}
          onPointerLeave={() => setCornerPressedSafe(false)}
          onClick={() => {
            setCornerPressedSafe(false);
            onExpandMap();
          }}
          style={{
            position: 'absolute',
            top: landscape ? 0 : 'env(safe-area-inset-top, 0px)',
            right: 0,
            width: landscape ? '50%' : '44%',
            height: landscape ? '100%' : '36%',
            border: 'none',
            background: 'transparent',
            padding: 0,
            margin: 0,
            cursor: 'pointer',
            zIndex: 15,
            WebkitTapHighlightColor: 'transparent',
          }}
        />
      </div>

      {/* Expanded Map Chrome (1:1 port of Android MapScreen.kt MapChrome with 「去导航」) */}
      <div
        aria-hidden={!mapExpanded}
        style={{
          position: 'absolute',
          inset: 0,
          zIndex: 25,
          opacity: mapExpanded ? 1 : 0,
          transition: mapExpanded
            ? `opacity ${SLM_MOTION.mapFadeInMs}ms cubic-bezier(0.22, 1, 0.36, 1)`
            : `opacity ${SLM_MOTION.mapFadeOutMs}ms ease-out`,
          pointerEvents: 'none',
        }}
      >
        {/* Top toolbar + optional compact traffic light */}
        <div
          style={{
            position: 'absolute',
            top: 'calc(env(safe-area-inset-top, 0px) + 14px)',
            left: 'calc(env(safe-area-inset-left, 0px) + 16px)',
            right: 'calc(env(safe-area-inset-right, 0px) + 16px)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '8px',
          }}
        >
          <div
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              pointerEvents: mapExpanded ? 'auto' : 'none',
            }}
          >
            <CollapseButton onClick={onCollapseMap} colors={colors} />
            <div style={{ flex: 1 }} />
            <button
              type="button"
              onClick={() => setShowNavPicker(true)}
              className="slm-floating-card-strong slm-pressable"
              style={{
                height: '44px',
                borderRadius: '999px',
                padding: '0 16px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '7px',
                color: colors.text,
                fontSize: '13px',
                lineHeight: '18px',
                fontWeight: 600,
                whiteSpace: 'nowrap',
              }}
            >
              <NavArrowGlyph color={colors.accent} />
              <span>去导航</span>
            </button>
            <SettingsButton onClick={onOpenSettings} colors={colors} />
          </div>

          <div style={{ pointerEvents: 'none' }}>
            <TrafficLightCapsule
              info={cruiseState.trafficLight}
              compact
              fromTop
              active={mapChromeActive}
              colors={colors}
            />
          </div>
        </div>

        {/* Bottom-left speed (+ limit) card; tapping collapses map back to cruise */}
        {(cruiseState.showSpeed || hasValidLimit) && (
          <button
            type="button"
            aria-label="返回巡航仪表盘"
            onClick={onCollapseMap}
            className="slm-floating-card-strong slm-pressable"
            style={{
              position: 'absolute',
              left: 'calc(env(safe-area-inset-left, 0px) + 16px)',
              bottom: 'calc(env(safe-area-inset-bottom, 0px) + 18px)',
              borderRadius: '20px',
              padding: '12px 18px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '14px',
              pointerEvents: mapExpanded ? 'auto' : 'none',
              textAlign: 'left',
            }}
          >
            {cruiseState.showSpeed && (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
                <span
                  className="slm-tabular"
                  style={{
                    fontSize: '36px',
                    lineHeight: 0.95,
                    fontWeight: 300,
                    letterSpacing: '-0.04em',
                    color: over ? colors.red : colors.text,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {cruiseState.speedKmh}
                </span>
                <span
                  style={{
                    marginTop: '3px',
                    paddingLeft: '0.75px',
                    fontSize: '11px',
                    lineHeight: '14px',
                    fontWeight: 500,
                    letterSpacing: '1.5px',
                    color: colors.muted,
                    whiteSpace: 'nowrap',
                  }}
                >
                  KM/H
                </span>
              </div>
            )}
            {hasValidLimit && <MiniLimitSign limit={cruiseState.limit} size={46} colors={colors} />}
          </button>
        )}

        {/* Bottom-right utility stack: traffic toggle + one-tap recenter */}
        <div
          style={{
            position: 'absolute',
            right: 'calc(env(safe-area-inset-right, 0px) + 16px)',
            bottom: 'calc(env(safe-area-inset-bottom, 0px) + 18px)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '10px',
            pointerEvents: mapExpanded ? 'auto' : 'none',
          }}
        >
          <TrafficToggleButton enabled={trafficEnabled} onClick={onToggleTraffic} colors={colors} />
          <LocateButton onClick={() => setRecenterKey((k) => k + 1)} colors={colors} />
        </div>
      </div>

      {/* Minimalist External Navigation Chooser */}
      {showNavPicker && (
        <SlmDialog
          title="去导航"
          onDismiss={() => setShowNavPicker(false)}
          confirmLabel=""
          dismissLabel="取消"
          hideConfirm
          colors={colors}
          onConfirm={() => setShowNavPicker(false)}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {navOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setShowNavPicker(false);
                  launchExternalNav(opt);
                }}
                className="slm-pressable"
                style={{
                  width: '100%',
                  minHeight: '46px',
                  borderRadius: '14px',
                  border: `0.5px solid ${colors.hairlineStrong}`,
                  backgroundColor: colors.surface2,
                  color: colors.text,
                  fontSize: '15px',
                  fontWeight: 500,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '0 14px',
                }}
              >
                <span>{opt.label}</span>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path
                    d="M9 6L15 12L9 18"
                    stroke={colors.muted}
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            ))}
          </div>
        </SlmDialog>
      )}
    </div>
  );
}

function CollapseButton({ onClick, colors }: { onClick: () => void; colors: SlmColors }) {
  return (
    <button
      type="button"
      aria-label="收起地图"
      onClick={onClick}
      className="slm-floating-card-strong slm-pressable"
      style={{
        width: '44px',
        height: '44px',
        borderRadius: '50%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 0,
        color: colors.text,
        flexShrink: 0,
      }}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M15 5L8.5 12L15 19"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}

function NavArrowGlyph({ color }: { color: string }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M3 11.2L20.5 3.5L12.8 21L10.7 13.3L3 11.2Z"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function TrafficToggleButton({
  enabled,
  onClick,
  colors,
}: {
  enabled: boolean;
  onClick: () => void;
  colors: SlmColors;
}) {
  const housing = enabled ? colors.accent : colors.muted;
  const mutedDot = colors.text === '#FFFFFF' ? 'rgba(152,152,157,0.72)' : 'rgba(110,110,115,0.72)';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label="实时路况"
      onClick={onClick}
      className="slm-floating-card-strong slm-pressable"
      style={{
        width: '48px',
        height: '48px',
        borderRadius: '50%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 0,
        backgroundColor: enabled ? colors.accentDim : undefined,
        border: enabled ? `1px solid ${colors.accent}` : `0.5px solid ${colors.hairlineStrong}`,
        transition: 'border-color 240ms ease, background-color 240ms ease',
      }}
    >
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <rect
          x="4.8"
          y="1"
          width="10.4"
          height="18"
          rx="4.4"
          stroke={housing}
          strokeWidth="1.8"
        />
        <circle cx="10" cy="5.5" r="2.1" fill={enabled ? colors.red : mutedDot} />
        <circle cx="10" cy="10" r="2.1" fill={enabled ? colors.amber : mutedDot} />
        <circle cx="10" cy="14.5" r="2.1" fill={enabled ? colors.green : mutedDot} />
      </svg>
    </button>
  );
}

function LocateButton({ onClick, colors }: { onClick: () => void; colors: SlmColors }) {
  return (
    <button
      type="button"
      aria-label="回到当前位置"
      onClick={onClick}
      className="slm-floating-card-strong slm-pressable"
      style={{
        width: '48px',
        height: '48px',
        borderRadius: '50%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 0,
        color: colors.accent,
      }}
    >
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="4.6" stroke="currentColor" strokeWidth="2" />
        <circle cx="12" cy="12" r="1.3" fill="currentColor" />
        <line x1="12" y1="2.2" x2="12" y2="5.6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        <line x1="12" y1="18.4" x2="12" y2="21.8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        <line x1="2.2" y1="12" x2="5.6" y2="12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        <line x1="18.4" y1="12" x2="21.8" y2="12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </button>
  );
}
