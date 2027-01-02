import { useEffect, useRef, useState } from 'react';
import { type LatLng, wgs84ToGcj02 } from '../../domain/coordUtil';
import { type SlmColors, prefersReducedMotion } from '../theme/tokens';
import { MapBackdrop } from './MapBackdrop';
import { BrowseCarMarkerSmoother } from './browseCarMarkerSmoother';
import {
  BrowseMapCameraFollower,
  CAMERA_FOLLOW_PROGRAMMATIC_YIELD_MS,
} from './browseMapCameraFollower';

// Unified clean camera height for AMap JS API 2.0 across home mini-map, expanded map, and recenter.
// AMap zoom 16.2 matches the clean main-road / campus LOD tier (~Baidu 17.2) without dense clutter.
export const AMAP_DEFAULT_ZOOM = 16.2;
// Explicit AMap 2.0 setZoomAndCenter animation duration kept strictly within CAMERA_FOLLOW_PROGRAMMATIC_YIELD_MS (460 ms).
const AMAP_PROGRAMMATIC_DURATION_MS = 400;

interface AMapTrafficLayer {
  show(): void;
  hide(): void;
}

interface AMapMarker {
  setPosition(lnglat: [number, number]): void;
  setContent(html: string): void;
}

interface AMapMap {
  setZoomAndCenter(
    zoom: number,
    center: [number, number],
    immediately?: boolean,
    duration?: number,
  ): void;
  setCenter(center: [number, number], immediately?: boolean): void;
  getCenter?(): { lng: number; lat: number; getLng?: () => number; getLat?: () => number };
  setZoom(zoom: number, immediately?: boolean): void;
  setMapStyle(style: string): void;
  setStatus(status: {
    dragEnable?: boolean;
    zoomEnable?: boolean;
    touchZoom?: boolean;
    doubleClickZoom?: boolean;
    scrollWheel?: boolean;
  }): void;
  add(overlays: AMapMarker | AMapTrafficLayer): void;
  remove?(overlays: AMapMarker | AMapTrafficLayer): void;
  on(event: string, handler: () => void): void;
  off(event: string, handler: () => void): void;
  destroy(): void;
}

interface AMapNamespace {
  Map: new (container: HTMLElement, opts: Record<string, unknown>) => AMapMap;
  Marker: new (opts: Record<string, unknown>) => AMapMarker;
  TileLayer: {
    Traffic: new (opts?: Record<string, unknown>) => AMapTrafficLayer;
  };
}

declare global {
  interface Window {
    AMap?: AMapNamespace;
    _AMapSecurityConfig?: {
      serviceHost?: string;
      securityJsCode?: string;
    };
    __veloraAMapReady?: () => void;
    __veloraAMapLoaded?: boolean;
  }
}

let loadedAmapKey = '';
let amapLoadPromise: Promise<AMapNamespace | null> | null = null;

function loadAMap(jsKey: string): Promise<AMapNamespace | null> {
  const cleanKey = jsKey.trim();
  if (!cleanKey || typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  // Immediately reuse AMap if already loaded (including via server-injected <script async> preload)
  if (window.AMap && (loadedAmapKey === cleanKey || loadedAmapKey === '')) {
    loadedAmapKey = cleanKey;
    return Promise.resolve(window.AMap);
  }
  if (amapLoadPromise && loadedAmapKey === cleanKey) {
    return amapLoadPromise;
  }

  // Always route security verification through same-origin /_AMapService proxy
  // so securityJsCode never leaves the server.
  window._AMapSecurityConfig = {
    serviceHost: `${window.location.origin}/_AMapService`,
  };

  const expectedSrc = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(cleanKey)}&callback=__veloraAMapReady`;
  loadedAmapKey = cleanKey;
  amapLoadPromise = new Promise<AMapNamespace | null>((resolve) => {
    let settled = false;
    const finish = (ns: AMapNamespace | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      if (!ns) {
        amapLoadPromise = null;
        loadedAmapKey = '';
      }
      resolve(ns);
    };

    const timeoutId = window.setTimeout(() => {
      finish(window.AMap ?? null);
    }, 10_000);

    window.__veloraAMapReady = () => {
      finish(window.AMap ?? null);
    };

    const existing = document.getElementById('velora-amap-sdk') as HTMLScriptElement | null;
    if (existing && existing.src === expectedSrc) {
      // Piggyback on the in-flight server-preloaded <script> without aborting or re-downloading
      if (window.AMap) {
        finish(window.AMap);
        return;
      }
      existing.addEventListener('error', () => finish(null), { once: true });
      return;
    }
    if (existing) existing.remove();

    const script = document.createElement('script');
    script.id = 'velora-amap-sdk';
    script.async = true;
    script.src = expectedSrc;
    script.onerror = () => finish(null);
    document.head.appendChild(script);
  });

  return amapLoadPromise;
}

function buildLocationDotHtml(accentColor: string): string {
  return `<div style="width:36px;height:36px;display:flex;align-items:center;justify-content:center;pointer-events:none;">
    <svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36">
      <circle cx="18" cy="18" r="18" fill="${accentColor}" fill-opacity="0.20"/>
      <circle cx="18" cy="18" r="9.7" fill="${accentColor}" stroke="#FFFFFF" stroke-width="3.2"/>
    </svg>
  </div>`;
}

function amapStyleForTheme(darkMap: boolean): string {
  return darkMap ? 'amap://styles/dark' : 'amap://styles/whitesmoke';
}

function readAmapCenter(map: AMapMap): LatLng | null {
  try {
    const c = map.getCenter?.();
    if (!c) return null;
    const lng = typeof c.getLng === 'function' ? c.getLng() : c.lng;
    const lat = typeof c.getLat === 'function' ? c.getLat() : c.lat;
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      return { lat, lng };
    }
  } catch {
    // Ignore SDK getter errors
  }
  return null;
}

export interface AMapViewProps {
  jsKey: string;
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

export function AMapView({
  jsKey,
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
}: AMapViewProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<AMapMap | null>(null);
  const amapNsRef = useRef<AMapNamespace | null>(null);
  const markerRef = useRef<AMapMarker | null>(null);
  const trafficLayerRef = useRef<AMapTrafficLayer | null>(null);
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
      const hidden = !visibleRef.current || (typeof document !== 'undefined' && document.hidden);
      if (!map || !marker || hidden) {
        const snapped = markerSmootherRef.current.snapToTarget(frameNow);
        if (snapped && marker) {
          marker.setPosition([snapped.lng, snapped.lat]);
        }
        const snappedCam = cameraFollowerRef.current.snapToTarget(
          snapped,
          { follow: followStateRef.current.follow },
          frameNow,
        );
        if (snappedCam && map) {
          map.setCenter([snappedCam.lng, snappedCam.lat], true);
        }
        return;
      }

      const markerStep = markerSmootherRef.current.sample(frameNow);
      marker.setPosition([markerStep.position.lng, markerStep.position.lat]);

      const camStep = cameraFollowerRef.current.evaluate({
        markerPos: markerStep.position,
        currentMapCenter: readAmapCenter(map),
        follow: followStateRef.current.follow,
        isMoving: followStateRef.current.isMoving,
        accuracyM: followStateRef.current.accuracyM,
        nowMs: frameNow,
        reducedMotion: prefersReducedMotion(),
        visible: true,
      });
      if (camStep.shouldApply && camStep.center) {
        map.setCenter([camStep.center.lng, camStep.center.lat], true);
      }

      if (markerStep.animating || camStep.animating) {
        frameRafRef.current = window.requestAnimationFrame(tick);
      }
    };
    frameRafRef.current = window.requestAnimationFrame(tick);
  };

  syncCameraStepRef.current = (nowMs: number) => {
    const map = mapRef.current;
    if (!map || !posRef.current.hasPosition) return;
    const markerStep = markerSmootherRef.current.sample(nowMs);
    const canAnimate = visibleRef.current && (typeof document === 'undefined' || !document.hidden);
    const camStep = cameraFollowerRef.current.evaluate({
      markerPos: markerStep.position,
      currentMapCenter: readAmapCenter(map),
      follow: followStateRef.current.follow,
      isMoving: followStateRef.current.isMoving,
      accuracyM: followStateRef.current.accuracyM,
      nowMs,
      reducedMotion: prefersReducedMotion(),
      visible: canAnimate,
    });
    if (camStep.shouldApply && camStep.center) {
      map.setCenter([camStep.center.lng, camStep.center.lat], true);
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
    return wgs84ToGcj02(lat, lng);
  };

  const triggerProgrammaticZoomAndCenter = (target: LatLng, nowMs: number) => {
    const map = mapRef.current;
    if (!map) return;
    clearYieldTimer();
    const canAnimate = visibleRef.current && (typeof document === 'undefined' || !document.hidden);
    const immediate = prefersReducedMotion() || !canAnimate;
    const yieldMs = immediate ? 0 : CAMERA_FOLLOW_PROGRAMMATIC_YIELD_MS;
    cameraFollowerRef.current.beginProgrammaticMove(target, nowMs, yieldMs);
    programmaticCallRef.current = true;
    try {
      if (immediate) {
        map.setZoomAndCenter(AMAP_DEFAULT_ZOOM, [target.lng, target.lat], true);
      } else {
        map.setZoomAndCenter(
          AMAP_DEFAULT_ZOOM,
          [target.lng, target.lat],
          false,
          AMAP_PROGRAMMATIC_DURATION_MS,
        );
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
  const [hasInitialPos, setHasInitialPos] = useState(false);
  const [mapRevealed, setMapRevealed] = useState(false);
  const initialCenterRef = useRef<{ lat: number; lng: number; rawLat: number; rawLng: number } | null>(
    null,
  );
  const accentRef = useRef(colors.accent);
  accentRef.current = colors.accent;

  const hasKey = jsKey.trim().length > 0;

  // Latch the very first valid position so AMap.Map is constructed directly at the user's real
  // location (never wasting a first-frame tile fetch on a hardcoded default city).
  useEffect(() => {
    if (!hasInitialPos && hasPosition) {
      const gcj = wgs84ToGcj02(latitude, longitude);
      initialCenterRef.current = {
        lat: gcj.lat,
        lng: gcj.lng,
        rawLat: latitude,
        rawLng: longitude,
      };
      setHasInitialPos(true);
    }
  }, [hasInitialPos, hasPosition, latitude, longitude]);

  useEffect(() => {
    let cancelled = false;
    if (!hasKey) {
      setSdkReady(false);
      setMapRevealed(false);
      return;
    }
    loadAMap(jsKey).then((ns) => {
      if (cancelled) return;
      amapNsRef.current = ns;
      setSdkReady(ns !== null);
      if (ns === null) {
        onLoadFailedRef.current?.();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [jsKey, hasKey]);

  // Instantiate AMap 2.0 ONCE at full 100%x100% viewport directly on the first real position
  useEffect(() => {
    const container = hostRef.current;
    const AMap = amapNsRef.current;
    const seed = initialCenterRef.current;
    if (!sdkReady || !hasInitialPos || !container || !AMap || !seed) return;

    const latest = posRef.current.hasPosition
      ? { ...wgs84ToGcj02(posRef.current.latitude, posRef.current.longitude), rawLat: posRef.current.latitude, rawLng: posRef.current.longitude }
      : seed;
    const initialLngLat: [number, number] = [latest.lng, latest.lat];
    const map = new AMap.Map(container, {
      viewMode: '2D',
      zoom: AMAP_DEFAULT_ZOOM,
      center: initialLngLat,
      mapStyle: amapStyleForTheme(darkMap),
      showBuildingBlock: false,
      showIndoorMap: false,
      dragEnable: false,
      zoomEnable: false,
      touchZoom: false,
      touchZoomCenter: 0,
      doubleClickZoom: false,
      scrollWheel: false,
      rotateEnable: false,
      pitchEnable: false,
      animateEnable: true,
      jogEnable: true,
    });
    mapRef.current = map;
    initializedPosRef.current = true;
    cameraFollowerRef.current.seed({ lat: latest.lat, lng: latest.lng });
    lastMarkerInputRef.current = null;

    if (posRef.current.hasPosition) {
      const curGcj = wgs84ToGcj02(posRef.current.latitude, posRef.current.longitude);
      markerSmootherRef.current.snap(curGcj, performance.now());
      lastMarkerInputRef.current = { lat: posRef.current.latitude, lng: posRef.current.longitude };
      const marker = new AMap.Marker({
        position: [curGcj.lng, curGcj.lat],
        content: buildLocationDotHtml(accentRef.current),
        anchor: 'center',
        zIndex: 20,
      });
      map.add(marker);
      markerRef.current = marker;
    }

    let revealed = false;
    const finishReveal = () => {
      if (revealed) return;
      revealed = true;
      cleanupReveal();
      setMapRevealed(true);
    };
    const revealTimerId = window.setTimeout(finishReveal, 650);
    const cleanupReveal = () => {
      window.clearTimeout(revealTimerId);
      try {
        map.off('complete', finishReveal);
      } catch {
        // Ignore listener cleanup errors
      }
    };
    revealCleanupRef.current = cleanupReveal;
    map.on('complete', finishReveal);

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
        cameraFollowerRef.current.onUserZoomEnd(readAmapCenter(map), markerPos, now, {
          follow: followStateRef.current.follow,
          reducedMotion: prefersReducedMotion(),
          visible: canAnimate,
        });
        syncCameraStepRef.current(now);
      } else if (cameraFollowerRef.current.isInProgrammaticMove(now)) {
        const released = cameraFollowerRef.current.onProgrammaticMoveEnd(
          readAmapCenter(map),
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
      cameraFollowerRef.current.onProgrammaticMoveEnd(readAmapCenter(map), markerPos, now, {
        follow: followStateRef.current.follow,
        reducedMotion: prefersReducedMotion(),
        visible: canAnimate,
      });
      if (!cameraFollowerRef.current.isInProgrammaticMove(now)) {
        clearYieldTimer();
        syncCameraStepRef.current(now);
      }
    };
    map.on('dragstart', handleUserDragStart);
    map.on('zoomstart', handleUserZoomStart);
    map.on('zoomend', handleUserZoomEnd);
    map.on('moveend', handleMoveEnd);

    return () => {
      stopFrameLoop();
      clearYieldTimer();
      markerSmootherRef.current.reset();
      cameraFollowerRef.current.reset();
      lastMarkerInputRef.current = null;
      revealCleanupRef.current?.();
      revealCleanupRef.current = null;
      try {
        map.off('dragstart', handleUserDragStart);
        map.off('zoomstart', handleUserZoomStart);
        map.off('zoomend', handleUserZoomEnd);
        map.off('moveend', handleMoveEnd);
        map.destroy();
      } catch {
        // Ignore teardown exceptions
      }
      mapRef.current = null;
      markerRef.current = null;
      trafficLayerRef.current = null;
      initializedPosRef.current = false;
      setMapRevealed(false);
    };
  }, [sdkReady, hasInitialPos]);

  // Sync map style between clean light ('whitesmoke') and dark ('dark')
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    try {
      map.setMapStyle(amapStyleForTheme(darkMap));
    } catch {
      // Ignore if map not initialized
    }
  }, [darkMap, sdkReady, hasInitialPos]);

  // Sync location dot accent color on theme change
  useEffect(() => {
    const marker = markerRef.current;
    if (!marker) return;
    marker.setContent(buildLocationDotHtml(colors.accent));
  }, [colors.accent]);

  // Sync map gesture interactivity
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.setStatus({
      dragEnable: interactive,
      zoomEnable: interactive,
      touchZoom: interactive,
      doubleClickZoom: interactive,
      scrollWheel: interactive,
    });
  }, [interactive, sdkReady, hasInitialPos]);

  // Keep camera untouched during normal expand/collapse;
  // only restore center & default zoom on collapse if user manually panned/zoomed.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !initializedPosRef.current) return;
    if (!expanded && cameraFollowerRef.current.needsCollapseRestore()) {
      const curPos = posRef.current;
      const now = performance.now();
      if (curPos.hasPosition) {
        const target = resolveDisplayTarget(now, curPos.latitude, curPos.longitude);
        triggerProgrammaticZoomAndCenter(target, now);
      } else {
        clearYieldTimer();
        cameraFollowerRef.current.beginProgrammaticMove(null, now, 0);
        programmaticCallRef.current = true;
        try {
          map.setZoom(AMAP_DEFAULT_ZOOM, prefersReducedMotion() || !visibleRef.current);
        } finally {
          programmaticCallRef.current = false;
        }
      }
    }
  }, [expanded, sdkReady, hasInitialPos]);

  // Lazy-create & sync traffic overlay (never instantiated on collapsed cold start)
  useEffect(() => {
    const map = mapRef.current;
    const AMap = amapNsRef.current;
    if (!map || !AMap) return;
    if (expanded && trafficEnabled) {
      if (!trafficLayerRef.current) {
        const traffic = new AMap.TileLayer.Traffic({
          zIndex: 10,
          zooms: [6, 22],
        });
        map.add(traffic);
        trafficLayerRef.current = traffic;
      }
      trafficLayerRef.current.show();
    } else if (trafficLayerRef.current) {
      trafficLayerRef.current.hide();
    }
  }, [expanded, trafficEnabled, sdkReady, hasInitialPos]);

  // Snap and stop display-only marker + camera rAF when occluded by a subpage or backgrounded
  useEffect(() => {
    const snapAndStop = () => {
      stopFrameLoop();
      const now = performance.now();
      const snapped = markerSmootherRef.current.snapToTarget(now);
      if (snapped && markerRef.current) {
        markerRef.current.setPosition([snapped.lng, snapped.lat]);
      }
      const snappedCam = cameraFollowerRef.current.snapToTarget(
        snapped,
        { follow: followStateRef.current.follow },
        now,
      );
      if (snappedCam && mapRef.current) {
        mapRef.current.setCenter([snappedCam.lng, snappedCam.lat], true);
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
    const AMap = amapNsRef.current;
    if (!map || !AMap) return;
    if (!hasPosition) {
      stopFrameLoop();
      markerSmootherRef.current.reset();
      cameraFollowerRef.current.onPositionLost();
      lastMarkerInputRef.current = null;
      if (markerRef.current) {
        try {
          map.remove?.(markerRef.current);
        } catch {
          // Ignore marker cleanup errors
        }
        markerRef.current = null;
      }
      return;
    }

    const gcj = wgs84ToGcj02(latitude, longitude);
    const lnglat: [number, number] = [gcj.lng, gcj.lat];
    const now = performance.now();
    const canAnimate = visibleRef.current && (typeof document === 'undefined' || !document.hidden);
    const reduced = prefersReducedMotion();

    let markerPos: LatLng;
    let markerAnimating = false;
    let markerHardJumped = false;
    const prevInput = lastMarkerInputRef.current;
    const coordChanged = !prevInput || prevInput.lat !== latitude || prevInput.lng !== longitude;

    if (!markerRef.current) {
      markerSmootherRef.current.snap(gcj, now);
      lastMarkerInputRef.current = { lat: latitude, lng: longitude };
      const marker = new AMap.Marker({
        position: lnglat,
        content: buildLocationDotHtml(accentRef.current),
        anchor: 'center',
        zIndex: 20,
      });
      map.add(marker);
      markerRef.current = marker;
      markerPos = gcj;
      markerHardJumped = true;
    } else if (coordChanged) {
      lastMarkerInputRef.current = { lat: latitude, lng: longitude };
      const step = markerSmootherRef.current.pushTarget(gcj, now, {
        reducedMotion: reduced,
        visible: canAnimate,
      });
      markerRef.current.setPosition([step.position.lng, step.position.lat]);
      markerPos = step.position;
      markerAnimating = step.animating;
      markerHardJumped = markerSmootherRef.current.didLastPushHardJump();
    } else {
      const step = markerSmootherRef.current.sample(now);
      markerPos = step.position;
      markerAnimating = step.animating;
    }

    const camStep = cameraFollowerRef.current.evaluate({
      markerPos,
      currentMapCenter: readAmapCenter(map),
      markerHardJumped,
      follow,
      isMoving,
      accuracyM,
      nowMs: now,
      reducedMotion: reduced,
      visible: canAnimate,
    });
    if (camStep.shouldApply && camStep.center) {
      map.setCenter([camStep.center.lng, camStep.center.lat], true);
    }

    if (markerAnimating || camStep.animating) {
      ensureFrameLoopRef.current();
    } else {
      stopFrameLoop();
    }
  }, [hasPosition, latitude, longitude, follow, isMoving, accuracyM, sdkReady, hasInitialPos]);

  // Explicit one-tap recenter
  useEffect(() => {
    if (recenterKey === 0) return;
    const map = mapRef.current;
    const curPos = posRef.current;
    if (!map || !curPos.hasPosition) return;
    const now = performance.now();
    const target = resolveDisplayTarget(now, curPos.latitude, curPos.longitude);
    triggerProgrammaticZoomAndCenter(target, now);
  }, [recenterKey]);

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        backgroundColor: hasKey ? colors.bg : colors.mapBg,
        overflow: 'hidden',
      }}
    >
      {!hasKey && <MapBackdrop colors={colors} landscape={landscape} />}
      <div
        ref={hostRef}
        className="velora-map-host velora-amap-host"
        style={{
          position: 'absolute',
          inset: 0,
          opacity: mapRevealed ? 1 : 0.001,
          transition: 'opacity 280ms ease-out',
        }}
      />
    </div>
  );
}
