import { useEffect, useRef, useState } from 'react';
import { type LatLng, wgs84ToBd09 } from '../../domain/coordUtil';
import { type SlmColors, prefersReducedMotion } from '../theme/tokens';
import { MapBackdrop } from './MapBackdrop';
import { BrowseCarMarkerSmoother } from './browseCarMarkerSmoother';
import { BrowseMapCameraFollower } from './browseMapCameraFollower';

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
  setCenter(pt: BMapGLPoint, opts?: { noAnimation?: boolean }): void;
  getCenter?(): BMapGLPoint;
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

function readBmapCenter(map: BMapGLMap): LatLng | null {
  try {
    const c = map.getCenter?.();
    if (c && Number.isFinite(c.lat) && Number.isFinite(c.lng)) {
      return { lat: c.lat, lng: c.lng };
    }
  } catch {
    // Ignore SDK getter errors
  }
  return null;
}

const BMAP_PROGRAMMATIC_YIELD_MS = 120;

export interface BaiduMapViewProps {
  ak: string;
  latitude: number;
  longitude: number;
  hasPosition: boolean;
  follow: boolean;
  isMoving?: boolean;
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
  isMoving = false,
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
  const cameraFollowerRef = useRef(new BrowseMapCameraFollower());
  const frameRafRef = useRef<number | null>(null);
  const yieldTimerRef = useRef<number | null>(null);
  const programmaticCallRef = useRef(false);
  const initializedPosRef = useRef(false);
  const lastMarkerInputRef = useRef<LatLng | null>(null);
  const revealCleanupRef = useRef<(() => void) | null>(null);
  const interactiveRef = useRef(interactive);
  interactiveRef.current = interactive;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const accentRef = useRef(colors.accent);
  accentRef.current = colors.accent;
  const posRef = useRef({ hasPosition, latitude, longitude });
  posRef.current = { hasPosition, latitude, longitude };
  const followStateRef = useRef({ follow, isMoving, accuracyM });
  followStateRef.current = { follow, isMoving, accuracyM };
  const onLoadFailedRef = useRef(onLoadFailed);
  onLoadFailedRef.current = onLoadFailed;

  const stopFrameLoop = () => {
    if (frameRafRef.current !== null) {
      window.cancelAnimationFrame(frameRafRef.current);
      frameRafRef.current = null;
    }
  };

  const clearYieldTimer = () => {
    if (yieldTimerRef.current !== null) {
      window.clearTimeout(yieldTimerRef.current);
      yieldTimerRef.current = null;
    }
  };

  const ensureFrameLoopRef = useRef<() => void>(() => {});
  const syncCameraStepRef = useRef<(nowMs: number) => void>(() => {});

  ensureFrameLoopRef.current = () => {
    if (frameRafRef.current !== null) return;
    const tick = (frameNow: number) => {
      frameRafRef.current = null;
      const map = mapRef.current;
      const marker = markerRef.current;
      const ns = bmapNsRef.current;
      const hidden = !visibleRef.current || (typeof document !== 'undefined' && document.hidden);
      if (!map || !marker || !ns || hidden) {
        const snapped = markerSmootherRef.current.snapToTarget(frameNow);
        if (snapped && marker && ns) {
          marker.setPosition(new ns.Point(snapped.lng, snapped.lat));
        }
        const snappedCam = cameraFollowerRef.current.snapToTarget(
          snapped,
          { follow: followStateRef.current.follow },
          frameNow,
        );
        if (snappedCam && map && ns) {
          map.setCenter(new ns.Point(snappedCam.lng, snappedCam.lat), { noAnimation: true });
        }
        return;
      }

      const markerStep = markerSmootherRef.current.sample(frameNow);
      marker.setPosition(new ns.Point(markerStep.position.lng, markerStep.position.lat));

      const camStep = cameraFollowerRef.current.evaluate({
        markerPos: markerStep.position,
        currentMapCenter: readBmapCenter(map),
        follow: followStateRef.current.follow,
        isMoving: followStateRef.current.isMoving,
        accuracyM: followStateRef.current.accuracyM,
        nowMs: frameNow,
        reducedMotion: prefersReducedMotion(),
        visible: true,
      });
      if (camStep.shouldApply && camStep.center) {
        map.setCenter(new ns.Point(camStep.center.lng, camStep.center.lat), { noAnimation: true });
      }

      if (markerStep.animating || camStep.animating) {
        frameRafRef.current = window.requestAnimationFrame(tick);
      }
    };
    frameRafRef.current = window.requestAnimationFrame(tick);
  };

  syncCameraStepRef.current = (nowMs: number) => {
    const map = mapRef.current;
    const ns = bmapNsRef.current;
    if (!map || !ns || !initializedPosRef.current || !posRef.current.hasPosition) return;
    const markerStep = markerSmootherRef.current.sample(nowMs);
    const canAnimate = visibleRef.current && (typeof document === 'undefined' || !document.hidden);
    const camStep = cameraFollowerRef.current.evaluate({
      markerPos: markerStep.position,
      currentMapCenter: readBmapCenter(map),
      follow: followStateRef.current.follow,
      isMoving: followStateRef.current.isMoving,
      accuracyM: followStateRef.current.accuracyM,
      nowMs,
      reducedMotion: prefersReducedMotion(),
      visible: canAnimate,
    });
    if (camStep.shouldApply && camStep.center) {
      map.setCenter(new ns.Point(camStep.center.lng, camStep.center.lat), { noAnimation: true });
    }
    if (markerStep.animating || camStep.animating) {
      ensureFrameLoopRef.current();
    } else {
      stopFrameLoop();
    }
  };

  const resolveDisplayTarget = (nowMs: number, lat: number, lng: number): LatLng => {
    if (markerRef.current && markerSmootherRef.current.hasPosition()) {
      return markerSmootherRef.current.sample(nowMs).position;
    }
    return wgs84ToBd09(lat, lng);
  };

  const triggerProgrammaticCenterAndZoom = (target: LatLng, nowMs: number) => {
    const map = mapRef.current;
    const ns = bmapNsRef.current;
    if (!map || !ns) return;
    clearYieldTimer();
    const canAnimate = visibleRef.current && (typeof document === 'undefined' || !document.hidden);
    const immediate = prefersReducedMotion() || !canAnimate;
    const yieldMs = immediate ? 0 : BMAP_PROGRAMMATIC_YIELD_MS;
    cameraFollowerRef.current.beginProgrammaticMove(target, nowMs, yieldMs);
    programmaticCallRef.current = true;
    try {
      const pt = new ns.Point(target.lng, target.lat);
      if (immediate) {
        map.setCenter(pt, { noAnimation: true });
        map.setZoom(MAP_DEFAULT_ZOOM, { noAnimation: true });
      } else {
        map.centerAndZoom(pt, MAP_DEFAULT_ZOOM);
      }
    } finally {
      programmaticCallRef.current = false;
    }
    if (yieldMs > 0) {
      yieldTimerRef.current = window.setTimeout(() => {
        yieldTimerRef.current = null;
        syncCameraStepRef.current(performance.now());
      }, yieldMs + 16);
    }
  };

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
    cameraFollowerRef.current.reset();
    lastMarkerInputRef.current = null;

    const handleUserDragStart = () => {
      if (!interactiveRef.current || programmaticCallRef.current) return;
      clearYieldTimer();
      cameraFollowerRef.current.onUserDragStart();
    };
    const handleUserZoomStart = () => {
      if (!interactiveRef.current || programmaticCallRef.current) return;
      cameraFollowerRef.current.onUserZoomStart(performance.now());
    };
    const handleUserZoomEnd = () => {
      const now = performance.now();
      const canAnimate = visibleRef.current && (typeof document === 'undefined' || !document.hidden);
      const markerPos = posRef.current.hasPosition
        ? markerSmootherRef.current.sample(now).position
        : null;
      if (cameraFollowerRef.current.isZooming()) {
        cameraFollowerRef.current.onUserZoomEnd(readBmapCenter(map), markerPos, now, {
          follow: followStateRef.current.follow,
          reducedMotion: prefersReducedMotion(),
          visible: canAnimate,
        });
        syncCameraStepRef.current(now);
      } else if (cameraFollowerRef.current.isInProgrammaticMove(now)) {
        const released = cameraFollowerRef.current.onProgrammaticMoveEnd(
          readBmapCenter(map),
          markerPos,
          now,
          {
            follow: followStateRef.current.follow,
            reducedMotion: prefersReducedMotion(),
            visible: canAnimate,
          },
        );
        if (released || !cameraFollowerRef.current.isInProgrammaticMove(now)) {
          clearYieldTimer();
          syncCameraStepRef.current(now);
        }
      }
    };
    const handleMoveEnd = () => {
      const now = performance.now();
      if (!cameraFollowerRef.current.isInProgrammaticMove(now)) return;
      const canAnimate = visibleRef.current && (typeof document === 'undefined' || !document.hidden);
      const markerPos = posRef.current.hasPosition
        ? markerSmootherRef.current.sample(now).position
        : null;
      cameraFollowerRef.current.onProgrammaticMoveEnd(readBmapCenter(map), markerPos, now, {
        follow: followStateRef.current.follow,
        reducedMotion: prefersReducedMotion(),
        visible: canAnimate,
      });
      if (!cameraFollowerRef.current.isInProgrammaticMove(now)) {
        clearYieldTimer();
        syncCameraStepRef.current(now);
      }
    };
    map.addEventListener('dragstart', handleUserDragStart);
    map.addEventListener('zoomstart', handleUserZoomStart);
    map.addEventListener('zoomend', handleUserZoomEnd);
    map.addEventListener('moveend', handleMoveEnd);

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
      stopFrameLoop();
      clearYieldTimer();
      markerSmootherRef.current.reset();
      cameraFollowerRef.current.reset();
      lastMarkerInputRef.current = null;
      revealCleanupRef.current?.();
      revealCleanupRef.current = null;
      try {
        map.removeEventListener('dragstart', handleUserDragStart);
        map.removeEventListener('zoomstart', handleUserZoomStart);
        map.removeEventListener('zoomend', handleUserZoomEnd);
        map.removeEventListener('moveend', handleMoveEnd);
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
    if (!expanded && cameraFollowerRef.current.needsCollapseRestore()) {
      const curPos = posRef.current;
      const now = performance.now();
      if (curPos.hasPosition) {
        const target = resolveDisplayTarget(now, curPos.latitude, curPos.longitude);
        triggerProgrammaticCenterAndZoom(target, now);
      } else {
        clearYieldTimer();
        cameraFollowerRef.current.beginProgrammaticMove(null, now, 0);
        programmaticCallRef.current = true;
        try {
          map.setZoom(MAP_DEFAULT_ZOOM, {
            noAnimation: prefersReducedMotion() || !visibleRef.current,
          });
        } finally {
          programmaticCallRef.current = false;
        }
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

  // Snap and stop display-only marker + camera rAF when occluded by a subpage or backgrounded
  useEffect(() => {
    const snapAndStop = () => {
      stopFrameLoop();
      const BMapGL = bmapNsRef.current;
      const now = performance.now();
      const snapped = markerSmootherRef.current.snapToTarget(now);
      if (snapped && markerRef.current && BMapGL) {
        markerRef.current.setPosition(new BMapGL.Point(snapped.lng, snapped.lat));
      }
      const snappedCam = cameraFollowerRef.current.snapToTarget(
        snapped,
        { follow: followStateRef.current.follow },
        now,
      );
      if (snappedCam && mapRef.current && BMapGL) {
        mapRef.current.setCenter(new BMapGL.Point(snappedCam.lng, snappedCam.lat), {
          noAnimation: true,
        });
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

  // Update blue location dot (CE-019) & lockstep display-only camera follow (CE-025)
  useEffect(() => {
    const map = mapRef.current;
    const BMapGL = bmapNsRef.current;
    if (!map || !BMapGL) return;
    if (!hasPosition) {
      stopFrameLoop();
      markerSmootherRef.current.reset();
      cameraFollowerRef.current.onPositionLost();
      lastMarkerInputRef.current = null;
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
    const canAnimate = visibleRef.current && (typeof document === 'undefined' || !document.hidden);
    const reduced = prefersReducedMotion();

    let markerPos: LatLng;
    let markerAnimating = false;
    let markerHardJumped = false;
    const prevInput = lastMarkerInputRef.current;
    const coordChanged = !prevInput || prevInput.lat !== latitude || prevInput.lng !== longitude;

    if (!markerRef.current) {
      markerSmootherRef.current.snap(bd, now);
      lastMarkerInputRef.current = { lat: latitude, lng: longitude };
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
      markerPos = bd;
      markerHardJumped = true;
    } else if (coordChanged) {
      lastMarkerInputRef.current = { lat: latitude, lng: longitude };
      const step = markerSmootherRef.current.pushTarget(bd, now, {
        reducedMotion: reduced,
        visible: canAnimate,
      });
      markerRef.current.setPosition(new BMapGL.Point(step.position.lng, step.position.lat));
      markerPos = step.position;
      markerAnimating = step.animating;
      markerHardJumped = markerSmootherRef.current.didLastPushHardJump();
    } else {
      const step = markerSmootherRef.current.sample(now);
      markerPos = step.position;
      markerAnimating = step.animating;
    }

    if (!initializedPosRef.current) {
      initializedPosRef.current = true;
      cameraFollowerRef.current.seed(bd);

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
      programmaticCallRef.current = true;
      try {
        map.centerAndZoom(pt, MAP_DEFAULT_ZOOM);
      } finally {
        programmaticCallRef.current = false;
      }
      return;
    }

    const camStep = cameraFollowerRef.current.evaluate({
      markerPos,
      currentMapCenter: readBmapCenter(map),
      markerHardJumped,
      follow,
      isMoving,
      accuracyM,
      nowMs: now,
      reducedMotion: reduced,
      visible: canAnimate,
    });
    if (camStep.shouldApply && camStep.center) {
      map.setCenter(new BMapGL.Point(camStep.center.lng, camStep.center.lat), {
        noAnimation: true,
      });
    }

    if (markerAnimating || camStep.animating) {
      ensureFrameLoopRef.current();
    } else {
      stopFrameLoop();
    }
  }, [hasPosition, latitude, longitude, follow, isMoving, accuracyM, sdkReady]);

  // Explicit one-tap recenter
  useEffect(() => {
    if (recenterKey === 0) return;
    const map = mapRef.current;
    const BMapGL = bmapNsRef.current;
    const curPos = posRef.current;
    if (!map || !BMapGL || !curPos.hasPosition) return;
    const now = performance.now();
    const target = resolveDisplayTarget(now, curPos.latitude, curPos.longitude);
    triggerProgrammaticCenterAndZoom(target, now);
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
