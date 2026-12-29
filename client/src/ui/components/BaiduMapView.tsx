import { useEffect, useRef, useState } from 'react';
import { haversineM, wgs84ToBd09 } from '../../domain/coordUtil';
import { type SlmColors, prefersReducedMotion } from '../theme/tokens';
import { MapBackdrop } from './MapBackdrop';
import { BrowseCarMarkerSmoother } from './browseCarMarkerSmoother';

// Unified camera height for both home corner mini-map and expanded full map:
// stays in BMapGL's clean main-road LOD tier (no cluttered dorm/POI labels),
// eliminates zoom/LOD jumps on expand/collapse, and pairs with 100%x100% full-viewport
// WebGL rendering so all tiles are pre-rendered before the very first tap.
export const MAP_DEFAULT_ZOOM = 17.2;

interface BMapGLPoint {
  lng: number;
  lat: number;
}

interface BMapGLSize {
  width: number;
  height: number;
}

interface BMapGLIcon {
  imageSize?: BMapGLSize;
}

interface BMapGLMarker {
  setPosition(pt: BMapGLPoint): void;
  setIcon(icon: BMapGLIcon): void;
}

interface BMapGLMap {
  centerAndZoom(pt: BMapGLPoint, zoom: number): void;
  panTo(pt: BMapGLPoint, opts?: { noAnimation?: boolean }): void;
  setCenter(pt: BMapGLPoint): void;
  setZoom(zoom: number, opts?: { noAnimation?: boolean }): void;
  setTilt(tilt: number): void;
  setHeading(heading: number): void;
  enableDragging(): void;
  disableDragging(): void;
  enableScrollWheelZoom(): void;
  disableScrollWheelZoom(): void;
  enableDoubleClickZoom(): void;
  disableDoubleClickZoom(): void;
  enablePinchToZoom(): void;
  disablePinchToZoom(): void;
  setTrafficOn(): void;
  setTrafficOff(): void;
  setMapStyleV2(opts: { styleId?: string; styleJson?: unknown[] }): void;
  addOverlay(overlay: BMapGLMarker): void;
  removeOverlay?(overlay: BMapGLMarker): void;
  addEventListener(event: string, handler: () => void): void;
  removeEventListener(event: string, handler: () => void): void;
  destroy?: () => void;
}

interface BMapGLNamespace {
  Map: new (container: HTMLElement, opts?: Record<string, unknown>) => BMapGLMap;
  Point: new (lng: number, lat: number) => BMapGLPoint;
  Size: new (w: number, h: number) => BMapGLSize;
  Icon: new (
    url: string,
    size: BMapGLSize,
    opts?: { anchor?: BMapGLSize; imageSize?: BMapGLSize },
  ) => BMapGLIcon;
  Marker: new (pt: BMapGLPoint, opts?: { icon?: BMapGLIcon; enableMassClear?: boolean }) => BMapGLMarker;
}

declare global {
  interface Window {
    BMapGL?: BMapGLNamespace;
    __veloraBMapGLReady?: () => void;
  }
}

/**
 * Clean light BMapGL palette tuned to closely match Android Baidu SDK theme 1:
 * cool off-white land, crisp white roads, subtle neutral campus areas, and soft mint parks.
 */
const VELORA_LIGHT_MAP_STYLE = [
  { featureType: 'background', elementType: 'geometry', stylers: { color: '#f4f5f7ff' } },
  { featureType: 'land', elementType: 'geometry', stylers: { color: '#f4f5f7ff' } },
  { featureType: 'manmade', elementType: 'geometry', stylers: { color: '#efeff4ff' } },
  { featureType: 'education', elementType: 'geometry', stylers: { color: '#eef0f4ff' } },
  { featureType: 'medical', elementType: 'geometry', stylers: { color: '#f2eff2ff' } },
  { featureType: 'building', elementType: 'geometry', stylers: { color: '#e9ecf1ff' } },
  { featureType: 'green', elementType: 'geometry', stylers: { color: '#cbefd0ff' } },
  { featureType: 'water', elementType: 'geometry', stylers: { color: '#b7e2f7ff' } },
  { featureType: 'highway', elementType: 'geometry.fill', stylers: { color: '#aab7c9ff' } },
  { featureType: 'highway', elementType: 'geometry.stroke', stylers: { color: '#94a3b8ff' } },
  { featureType: 'arterial', elementType: 'geometry.fill', stylers: { color: '#ffffffff' } },
  { featureType: 'arterial', elementType: 'geometry.stroke', stylers: { color: '#dfe3eaff' } },
  { featureType: 'local', elementType: 'geometry.fill', stylers: { color: '#ffffffff' } },
  { featureType: 'local', elementType: 'geometry.stroke', stylers: { color: '#e6e9efff' } },
  { featureType: 'railway', elementType: 'geometry', stylers: { color: '#c8cdd6ff' } },
  { featureType: 'subway', elementType: 'geometry', stylers: { color: '#c8cdd6ff' } },
  { featureType: 'road', elementType: 'labels.text.fill', stylers: { color: '#556070ff' } },
  { featureType: 'road', elementType: 'labels.text.stroke', stylers: { color: '#ffffffff' } },
  { featureType: 'districtlabel', elementType: 'labels.text.fill', stylers: { color: '#4c5666ff' } },
  { featureType: 'districtlabel', elementType: 'labels.text.stroke', stylers: { color: '#ffffffff' } },
  { featureType: 'poilabel', elementType: 'labels.text.fill', stylers: { color: '#5e6878ff' } },
  { featureType: 'poilabel', elementType: 'labels.text.stroke', stylers: { color: '#ffffffff' } },
];

/**
 * Curated dark anti-glare BMapGL styleJson aligned with Velora DARK_COLORS.
 */
const VELORA_DARK_MAP_STYLE = [
  { featureType: 'background', elementType: 'geometry', stylers: { color: '#0d0e12ff' } },
  { featureType: 'land', elementType: 'geometry', stylers: { color: '#14161bff' } },
  { featureType: 'water', elementType: 'geometry', stylers: { color: '#0f1b2bff' } },
  { featureType: 'green', elementType: 'geometry', stylers: { color: '#15221aff' } },
  { featureType: 'manmade', elementType: 'geometry', stylers: { color: '#171920ff' } },
  { featureType: 'education', elementType: 'geometry', stylers: { color: '#171920ff' } },
  { featureType: 'building', elementType: 'geometry', stylers: { color: '#1c1f27ff' } },
  { featureType: 'highway', elementType: 'geometry.fill', stylers: { color: '#2c3240ff' } },
  { featureType: 'highway', elementType: 'geometry.stroke', stylers: { color: '#1e222cff' } },
  { featureType: 'arterial', elementType: 'geometry.fill', stylers: { color: '#242832ff' } },
  { featureType: 'arterial', elementType: 'geometry.stroke', stylers: { color: '#191c24ff' } },
  { featureType: 'local', elementType: 'geometry.fill', stylers: { color: '#1e2129ff' } },
  { featureType: 'local', elementType: 'geometry.stroke', stylers: { color: '#16181eff' } },
  { featureType: 'railway', elementType: 'geometry', stylers: { color: '#222630ff' } },
  { featureType: 'subway', elementType: 'geometry', stylers: { color: '#222630ff' } },
  { featureType: 'districtlabel', elementType: 'labels.text.fill', stylers: { color: '#9a9da8ff' } },
  { featureType: 'districtlabel', elementType: 'labels.text.stroke', stylers: { color: '#0d0e12ff' } },
  { featureType: 'poilabel', elementType: 'labels.text.fill', stylers: { color: '#848894ff' } },
  { featureType: 'poilabel', elementType: 'labels.text.stroke', stylers: { color: '#0d0e12ff' } },
  { featureType: 'road', elementType: 'labels.text.fill', stylers: { color: '#8e929eff' } },
  { featureType: 'road', elementType: 'labels.text.stroke', stylers: { color: '#0d0e12ff' } },
  { featureType: 'administrative', elementType: 'labels.text.fill', stylers: { color: '#8e929eff' } },
];

let loadedAk = '';
let loadPromise: Promise<BMapGLNamespace | null> | null = null;

function loadBMapGL(ak: string): Promise<BMapGLNamespace | null> {
  const cleanAk = ak.trim();
  if (!cleanAk || typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  if (window.BMapGL && loadedAk === cleanAk) {
    return Promise.resolve(window.BMapGL);
  }
  if (loadPromise && loadedAk === cleanAk) {
    return loadPromise;
  }

  loadedAk = cleanAk;
  loadPromise = new Promise<BMapGLNamespace | null>((resolve) => {
    const timeoutId = window.setTimeout(() => {
      if (!window.BMapGL) {
        loadPromise = null;
        loadedAk = '';
      }
      resolve(window.BMapGL ?? null);
    }, 10_000);

    window.__veloraBMapGLReady = () => {
      window.clearTimeout(timeoutId);
      resolve(window.BMapGL ?? null);
    };

    const existing = document.getElementById('velora-bmapgl-sdk');
    if (existing) existing.remove();

    const script = document.createElement('script');
    script.id = 'velora-bmapgl-sdk';
    script.async = true;
    script.src = `https://api.map.baidu.com/api?type=webgl&v=1.0&ak=${encodeURIComponent(cleanAk)}&callback=__veloraBMapGLReady`;
    script.onerror = () => {
      window.clearTimeout(timeoutId);
      loadPromise = null;
      loadedAk = '';
      resolve(null);
    };
    document.head.appendChild(script);
  });

  return loadPromise;
}

function buildLocationDotDataUrl(accentColor: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36">
    <circle cx="18" cy="18" r="18" fill="${accentColor}" fill-opacity="0.20"/>
    <circle cx="18" cy="18" r="9.7" fill="${accentColor}" stroke="#FFFFFF" stroke-width="3.2"/>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export interface BaiduMapViewProps {
  ak: string;
  latitude: number;
  longitude: number;
  hasPosition: boolean;
  follow: boolean;
  accuracyM: number;
  expanded: boolean;
  interactive: boolean;
  visible?: boolean;
  landscape: boolean;
  darkMap: boolean;
  trafficEnabled: boolean;
  recenterKey: number;
  colors: SlmColors;
  onLoadFailed?: () => void;
}

export function BaiduMapView({
  ak,
  latitude,
  longitude,
  hasPosition,
  follow,
  accuracyM,
  expanded,
  interactive,
  visible = true,
  landscape,
  darkMap,
  trafficEnabled,
  recenterKey,
  colors,
  onLoadFailed,
}: BaiduMapViewProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<BMapGLMap | null>(null);
  const bmapNsRef = useRef<BMapGLNamespace | null>(null);
  const markerRef = useRef<BMapGLMarker | null>(null);
  const markerSmootherRef = useRef(new BrowseCarMarkerSmoother());
  const markerRafRef = useRef<number | null>(null);
  const initializedPosRef = useRef(false);
  const lastFollowedPosRef = useRef<{ lat: number; lng: number } | null>(null);
  const userDetachedRef = useRef(false);
  const revealCleanupRef = useRef<(() => void) | null>(null);
  const interactiveRef = useRef(interactive);
  interactiveRef.current = interactive;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const accentRef = useRef(colors.accent);
  accentRef.current = colors.accent;
  const posRef = useRef({ hasPosition, latitude, longitude });
  posRef.current = { hasPosition, latitude, longitude };
  const onLoadFailedRef = useRef(onLoadFailed);
  onLoadFailedRef.current = onLoadFailed;

  const [sdkReady, setSdkReady] = useState(false);
  const [mapRevealed, setMapRevealed] = useState(false);

  const hasAk = ak.trim().length > 0;

  // Load BMapGL script whenever AK is configured
  useEffect(() => {
    let cancelled = false;
    if (!hasAk) {
      setSdkReady(false);
      setMapRevealed(false);
      return;
    }
    loadBMapGL(ak).then((ns) => {
      if (cancelled) return;
      bmapNsRef.current = ns;
      setSdkReady(ns !== null);
      if (ns === null) {
        onLoadFailedRef.current?.();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [ak, hasAk]);

  // Instantiate BMapGL Map at full 100%x100% viewport once SDK is ready
  useEffect(() => {
    const container = hostRef.current;
    const BMapGL = bmapNsRef.current;
    if (!sdkReady || !container || !BMapGL) return;

    const map = new BMapGL.Map(container, {
      enableRotate: false,
      enableTilt: false,
    });
    mapRef.current = map;
    initializedPosRef.current = false;
    userDetachedRef.current = false;

    const handleUserCameraChange = () => {
      if (interactiveRef.current) {
        userDetachedRef.current = true;
      }
    };
    map.addEventListener('dragstart', handleUserCameraChange);
    map.addEventListener('zoomstart', handleUserCameraChange);

    // Seed neutrally at unified zoom (kept opacity 0 until first real position & tiles load)
    map.centerAndZoom(new BMapGL.Point(118.7969, 32.0603), MAP_DEFAULT_ZOOM);
    map.setTilt(0);
    map.setHeading(0);
    map.disableDragging();
    map.disableScrollWheelZoom();
    map.disableDoubleClickZoom();
    map.disablePinchToZoom();
    try {
      map.setMapStyleV2({ styleJson: darkMap ? VELORA_DARK_MAP_STYLE : VELORA_LIGHT_MAP_STYLE });
    } catch {
      // Style will also re-apply in theme effect
    }

    return () => {
      if (markerRafRef.current !== null) {
        window.cancelAnimationFrame(markerRafRef.current);
        markerRafRef.current = null;
      }
      markerSmootherRef.current.reset();
      revealCleanupRef.current?.();
      revealCleanupRef.current = null;
      try {
        map.removeEventListener('dragstart', handleUserCameraChange);
        map.removeEventListener('zoomstart', handleUserCameraChange);
        map.destroy?.();
      } catch {
        // Ignore SDK teardown exceptions
      }
      mapRef.current = null;
      markerRef.current = null;
      initializedPosRef.current = false;
      setMapRevealed(false);
    };
  }, [sdkReady]);

  // Sync map theme (Android-aligned light styleJson vs dark styleJson)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    try {
      map.setMapStyleV2({ styleJson: darkMap ? VELORA_DARK_MAP_STYLE : VELORA_LIGHT_MAP_STYLE });
    } catch {
      // Ignore style apply failure on uninitialized map
    }
  }, [darkMap, sdkReady]);

  // Sync location dot icon color when theme accent changes
  useEffect(() => {
    const BMapGL = bmapNsRef.current;
    const marker = markerRef.current;
    if (!BMapGL || !marker) return;
    const icon = new BMapGL.Icon(buildLocationDotDataUrl(colors.accent), new BMapGL.Size(36, 36), {
      anchor: new BMapGL.Size(18, 18),
      imageSize: new BMapGL.Size(36, 36),
    });
    marker.setIcon(icon);
  }, [colors.accent]);

  // Sync map gesture interactivity
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (interactive) {
      map.enableDragging();
      map.enableScrollWheelZoom();
      map.enableDoubleClickZoom();
      map.enablePinchToZoom();
    } else {
      map.disableDragging();
      map.disableScrollWheelZoom();
      map.disableDoubleClickZoom();
      map.disablePinchToZoom();
    }
  }, [interactive, sdkReady]);

  // Keep camera untouched during normal expand/collapse (identical 17.2 height);
  // only restore center & default zoom on collapse if the user manually panned/zoomed.
  useEffect(() => {
    const map = mapRef.current;
    const BMapGL = bmapNsRef.current;
    if (!map || !BMapGL || !initializedPosRef.current) return;
    if (!expanded && userDetachedRef.current) {
      userDetachedRef.current = false;
      const curPos = posRef.current;
      if (curPos.hasPosition) {
        const bd = wgs84ToBd09(curPos.latitude, curPos.longitude);
        lastFollowedPosRef.current = { lat: curPos.latitude, lng: curPos.longitude };
        map.centerAndZoom(new BMapGL.Point(bd.lng, bd.lat), MAP_DEFAULT_ZOOM);
      } else {
        map.setZoom(MAP_DEFAULT_ZOOM);
      }
    }
  }, [expanded, sdkReady]);

  // Sync traffic layer (strictly off when collapsed on home screen)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    try {
      if (expanded && trafficEnabled) {
        map.setTrafficOn();
      } else {
        map.setTrafficOff();
      }
    } catch {
      // Ignore if tiles not ready yet
    }
  }, [expanded, trafficEnabled, sdkReady]);

  // Snap and stop display-only marker rAF when occluded by a subpage or backgrounded
  useEffect(() => {
    const snapAndStop = () => {
      if (markerRafRef.current !== null) {
        window.cancelAnimationFrame(markerRafRef.current);
        markerRafRef.current = null;
      }
      const BMapGL = bmapNsRef.current;
      const snapped = markerSmootherRef.current.snapToTarget(performance.now());
      if (snapped && markerRef.current && BMapGL) {
        markerRef.current.setPosition(new BMapGL.Point(snapped.lng, snapped.lat));
      }
    };

    if (!visible) {
      snapAndStop();
    }

    const onVisibility = () => {
      if (document.hidden) {
        snapAndStop();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [visible]);

  // Update blue location dot (display-only linear smoothing) & follow GPS with accuracy deadband
  useEffect(() => {
    const map = mapRef.current;
    const BMapGL = bmapNsRef.current;
    if (!map || !BMapGL) return;
    if (!hasPosition) {
      if (markerRafRef.current !== null) {
        window.cancelAnimationFrame(markerRafRef.current);
        markerRafRef.current = null;
      }
      markerSmootherRef.current.reset();
      if (markerRef.current) {
        try {
          map.removeOverlay?.(markerRef.current);
        } catch {
          // Ignore overlay cleanup errors
        }
        markerRef.current = null;
      }
      return;
    }

    const bd = wgs84ToBd09(latitude, longitude);
    const pt = new BMapGL.Point(bd.lng, bd.lat);
    const now = performance.now();

    if (!markerRef.current) {
      markerSmootherRef.current.snap(bd, now);
      const icon = new BMapGL.Icon(
        buildLocationDotDataUrl(accentRef.current),
        new BMapGL.Size(36, 36),
        {
          anchor: new BMapGL.Size(18, 18),
          imageSize: new BMapGL.Size(36, 36),
        },
      );
      const marker = new BMapGL.Marker(pt, { icon, enableMassClear: false });
      map.addOverlay(marker);
      markerRef.current = marker;
    } else {
      const canAnimate = visibleRef.current && (typeof document === 'undefined' || !document.hidden);
      const step = markerSmootherRef.current.pushTarget(bd, now, {
        reducedMotion: prefersReducedMotion(),
        visible: canAnimate,
      });
      markerRef.current.setPosition(new BMapGL.Point(step.position.lng, step.position.lat));
      if (step.animating) {
        if (markerRafRef.current === null) {
          const tick = (frameNow: number) => {
            markerRafRef.current = null;
            const ns = bmapNsRef.current;
            if (
              !markerRef.current ||
              !ns ||
              !visibleRef.current ||
              (typeof document !== 'undefined' && document.hidden)
            ) {
              const snapped = markerSmootherRef.current.snapToTarget(frameNow);
              if (snapped && markerRef.current && ns) {
                markerRef.current.setPosition(new ns.Point(snapped.lng, snapped.lat));
              }
              return;
            }
            const next = markerSmootherRef.current.sample(frameNow);
            markerRef.current.setPosition(new ns.Point(next.position.lng, next.position.lat));
            if (next.animating) {
              markerRafRef.current = window.requestAnimationFrame(tick);
            }
          };
          markerRafRef.current = window.requestAnimationFrame(tick);
        }
      } else if (markerRafRef.current !== null) {
        window.cancelAnimationFrame(markerRafRef.current);
        markerRafRef.current = null;
      }
    }

    if (!initializedPosRef.current) {
      initializedPosRef.current = true;
      lastFollowedPosRef.current = { lat: latitude, lng: longitude };

      revealCleanupRef.current?.();
      let revealed = false;
      const finishReveal = () => {
        if (revealed) return;
        revealed = true;
        cleanup();
        setMapRevealed(true);
      };
      const timerId = window.setTimeout(finishReveal, 450);
      const cleanup = () => {
        window.clearTimeout(timerId);
        try {
          map.removeEventListener('tilesloaded', finishReveal);
        } catch {
          // Ignore listener removal errors
        }
      };
      revealCleanupRef.current = cleanup;

      map.addEventListener('tilesloaded', finishReveal);
      map.centerAndZoom(pt, MAP_DEFAULT_ZOOM);
      return;
    }

    if (follow && !userDetachedRef.current) {
      const prev = lastFollowedPosRef.current;
      const deadbandM = Math.max(20, (accuracyM || 0) * 0.8);
      if (!prev || haversineM(prev.lat, prev.lng, latitude, longitude) >= deadbandM) {
        lastFollowedPosRef.current = { lat: latitude, lng: longitude };
        map.panTo(pt);
      }
    }
  }, [hasPosition, latitude, longitude, follow, accuracyM, sdkReady]);

  // Explicit one-tap recenter
  useEffect(() => {
    if (recenterKey === 0) return;
    const map = mapRef.current;
    const BMapGL = bmapNsRef.current;
    const curPos = posRef.current;
    if (!map || !BMapGL || !curPos.hasPosition) return;
    userDetachedRef.current = false;
    const bd = wgs84ToBd09(curPos.latitude, curPos.longitude);
    const pt = new BMapGL.Point(bd.lng, bd.lat);
    lastFollowedPosRef.current = { lat: curPos.latitude, lng: curPos.longitude };
    map.centerAndZoom(pt, MAP_DEFAULT_ZOOM);
  }, [recenterKey]);

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        // Match Android MapLayer liveMap behavior: clean blank page background while waiting for
        // GPS/tiles (never show decorative MapBackdrop when live AK is configured).
        backgroundColor: hasAk ? colors.bg : colors.mapBg,
        overflow: 'hidden',
      }}
    >
      {!hasAk && <MapBackdrop colors={colors} landscape={landscape} />}
      <div
        ref={hostRef}
        className="velora-map-host velora-bmap-host"
        style={{
          position: 'absolute',
          inset: 0,
          opacity: mapRevealed ? 1 : 0,
          transition: 'opacity 280ms ease-out',
        }}
      />
    </div>
  );
}
