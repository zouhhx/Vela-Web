import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyGpsSample, type GpsSample, type TrafficLightInfo } from '../domain/models';
import { AMAP_DEFAULT_ZOOM } from '../ui/components/AMapView';
import { MAP_DEFAULT_ZOOM } from '../ui/components/BaiduMapView';
import { shouldIntervalAvgContinueRaf } from '../ui/components/IntervalAvgCircle';
import {
  computeMapRevealTransforms,
  resolveMapLayerActivity,
  selectMapEngine,
} from '../ui/components/MapTransitionLayer';
import { shouldSpeedGaugeContinueRaf } from '../ui/components/SpeedGauge';
import {
  TrafficLightCapsule,
  shouldTrafficLightTick,
} from '../ui/components/TrafficLightCapsule';
import { BrowseCarMarkerSmoother } from '../ui/components/browseCarMarkerSmoother';
import { DARK_COLORS } from '../ui/theme/tokens';
import {
  MAX_CRUISE_TRACK_POINTS,
  WebCruiseProvider,
  pruneTrackAfterTurn,
} from './cruiseProvider';
import { buildExternalNavOptions, detectNavPlatform } from './externalNav';

describe('Map zoom, pure-GPU reveal curtains, and external nav schemes', () => {
  it('uses unified clean-LOD camera zooms for AMap 2.0 and Baidu BMapGL fallback', () => {
    expect(AMAP_DEFAULT_ZOOM).toBeCloseTo(16.2, 3);
    expect(MAP_DEFAULT_ZOOM).toBeCloseTo(17.2, 3);
  });

  it('computes pure-GPU translate3d and opacity values for portrait and landscape transitions', () => {
    const portraitCollapsed = computeMapRevealTransforms(0, false);
    expect(portraitCollapsed.mapTransform).toBe('translate3d(31.000%, -31.000%, 0)');
    expect(portraitCollapsed.leftCurtainTransform).toBe('translate3d(0.000%, 0, 0)');
    expect(portraitCollapsed.bottomCurtainTransform).toBe('translate3d(0, 0.000%, 0)');
    expect(portraitCollapsed.curtainOpacity).toBe(1);

    const portraitMid = computeMapRevealTransforms(0.5, false);
    expect(portraitMid.mapTransform).toBe('translate3d(15.500%, -15.500%, 0)');
    expect(portraitMid.leftCurtainTransform).toBe('translate3d(-41.000%, 0, 0)');
    expect(portraitMid.bottomCurtainTransform).toBe('translate3d(0, 37.000%, 0)');
    expect(portraitMid.curtainOpacity).toBeCloseTo(0.5, 4);

    const portraitExpanded = computeMapRevealTransforms(1, false);
    expect(portraitExpanded.mapTransform).toBe('translate3d(0%, 0%, 0)');
    expect(portraitExpanded.curtainOpacity).toBe(0);

    const landscapeCollapsed = computeMapRevealTransforms(0, true);
    expect(landscapeCollapsed.mapTransform).toBe('translate3d(25.000%, 0, 0)');
    expect(landscapeCollapsed.curtainOpacity).toBe(1);
  });

  it('detects iOS, iPadOS desktop UA, Android, and desktop accurately', () => {
    expect(detectNavPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)', 5)).toBe('ios');
    expect(detectNavPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe('ios');
    expect(detectNavPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0)).toBe('other');
    expect(detectNavPlatform('Mozilla/5.0 (Linux; Android 14; Pixel 8)', 5)).toBe('android');
  });

  it('builds platform-specific external nav targets with valid coordinate schemes', () => {
    const iosOpts = buildExternalNavOptions('ios', { lat: 32.06, lng: 118.79 });
    expect(iosOpts.map((o) => o.id)).toEqual(['apple', 'amap', 'baidu']);
    expect(iosOpts[0].url).toMatch(/^maps:\/\/\?ll=32\.\d+,118\.\d+$/);
    expect(iosOpts[1].url).toContain('iosamap://');
    expect(iosOpts[2].url).toContain('baidumap://');

    const androidOpts = buildExternalNavOptions('android', { lat: 32.06, lng: 118.79 });
    expect(androidOpts.map((o) => o.id)).toEqual(['system', 'amap', 'baidu']);
    expect(androidOpts[0].url).toBe('geo:32.060000,118.790000');
    expect(androidOpts[1].url).toContain('androidamap://');

    const desktopOpts = buildExternalNavOptions('other', null);
    expect(desktopOpts.every((o) => o.openInNewTab === true)).toBe(true);
  });

  it('selects loading state before /api/config resolves and falls back cleanly on SDK load failure', () => {
    expect(
      selectMapEngine({
        configLoading: true,
        amapConfigured: false,
        amapJsKey: '',
        amapFailed: false,
        browserMapAk: '',
        baiduFailed: false,
      }),
    ).toBe('loading');

    expect(
      selectMapEngine({
        configLoading: false,
        amapConfigured: true,
        amapJsKey: 'AMAP_KEY',
        amapFailed: false,
        browserMapAk: 'BAIDU_AK',
        baiduFailed: false,
      }),
    ).toBe('amap');

    // AMap SDK blocked/failed -> automatically falls back to Baidu BMapGL
    expect(
      selectMapEngine({
        configLoading: false,
        amapConfigured: true,
        amapJsKey: 'AMAP_KEY',
        amapFailed: true,
        browserMapAk: 'BAIDU_AK',
        baiduFailed: false,
      }),
    ).toBe('baidu');

    // Both failed -> falls back to geometric MapBackdrop
    expect(
      selectMapEngine({
        configLoading: false,
        amapConfigured: true,
        amapJsKey: 'AMAP_KEY',
        amapFailed: true,
        browserMapAk: 'BAIDU_AK',
        baiduFailed: true,
      }),
    ).toBe('backdrop');
  });
});

describe('WebCruiseProvider client fetch timeout, deduplication, and session reset', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('aborts hanging cruise fetch on client timeout, recovers on next poll, deduplicates ticks, and resets ACTIVE to IDLE', async () => {
    vi.useFakeTimers();
    let cruiseCallCount = 0;
    const requestedPointLists: string[] = [];

    const mockFetch = vi.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/health')) {
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, configured: true }), { status: 200 }),
        );
      }
      if (url.includes('/api/cruise/')) {
        cruiseCallCount += 1;
        const parsedUrl = new URL(url, 'http://localhost');
        requestedPointLists.push(parsedUrl.searchParams.get('point_list') ?? '');
        if (cruiseCallCount === 1) {
          // Hang until client AbortController times out
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new DOMException('Aborted', 'AbortError'));
            });
          });
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              status: 0,
              message: 'ok',
              result: { routes: [{ route_id: 'r1', data_version: 'v1', camera_list: [] }] },
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });
    vi.stubGlobal('fetch', mockFetch);

    const provider = new WebCruiseProvider({
      fetchTimeoutMs: 500,
      healthTimeoutMs: 500,
      pollIntervalMs: 1_000,
    });
    provider.start();
    await vi.advanceTimersByTimeAsync(10);

    const nowWall = Date.now();
    const nowElapsed = performance.now();
    const sample: GpsSample = {
      ...createEmptyGpsSample(),
      latitude: 31.23,
      longitude: 121.47,
      speedMps: 10,
      accuracyM: 6,
      timestampMs: nowWall,
      elapsedMs: nowElapsed,
      hasFix: true,
      hasAccuracy: true,
      hasSpeed: true,
    };

    // Feeding the exact same fix twice must NOT duplicate it in point_list
    provider.updateLocation(sample);
    provider.updateLocation(sample);
    expect(cruiseCallCount).toBe(1);
    expect(requestedPointLists[0].split(';')).toHaveLength(1);

    // Client timeout fires at 500ms -> marks UNAVAILABLE and releases inflight lock
    await vi.advanceTimersByTimeAsync(550);
    expect(provider.getSnapshot().serviceStatus.cruise).toBe('UNAVAILABLE');

    // Advance past CruiseRequestPolicy's 60s moving interval, then feed fresh fix -> recovers cleanly to ACTIVE
    await vi.advanceTimersByTimeAsync(60_000);
    const sample2: GpsSample = {
      ...sample,
      latitude: 31.231,
      timestampMs: Date.now(),
      elapsedMs: performance.now(),
    };
    provider.updateLocation(sample2);
    await vi.advanceTimersByTimeAsync(50);
    expect(cruiseCallCount).toBe(2);
    expect(provider.getSnapshot().serviceStatus.cruise).toBe('ACTIVE');

    // Foreground resume resetSession clears road and resets ACTIVE -> IDLE
    provider.resetSession();
    expect(provider.getSnapshot().road.isValid).toBe(false);
    expect(provider.getSnapshot().serviceStatus.cruise).toBe('IDLE');

    provider.stop();
  });
});

describe('CE-011 hidden cruise layer animation and ticker gating', () => {
  it('resolves home cruise visibility and expanded map chrome activity across shell/map transitions', () => {
    // Normal home screen
    expect(
      resolveMapLayerActivity({ shellVisible: true, mapExpanded: false, mapSettled: false }),
    ).toEqual({ cruiseVisible: true, mapChromeActive: false });

    // Expanding map: keep cruise alive during fade-out while waking expanded chrome immediately
    expect(
      resolveMapLayerActivity({ shellVisible: true, mapExpanded: true, mapSettled: false }),
    ).toEqual({ cruiseVisible: true, mapChromeActive: true });

    // Expanded map settled: pause hidden home cruise completely
    expect(
      resolveMapLayerActivity({ shellVisible: true, mapExpanded: true, mapSettled: true }),
    ).toEqual({ cruiseVisible: false, mapChromeActive: true });

    // Any subpage covering the shell pauses both home cruise and expanded map chrome
    expect(
      resolveMapLayerActivity({ shellVisible: false, mapExpanded: false, mapSettled: false }),
    ).toEqual({ cruiseVisible: false, mapChromeActive: false });
    expect(
      resolveMapLayerActivity({ shellVisible: false, mapExpanded: true, mapSettled: true }),
    ).toEqual({ cruiseVisible: false, mapChromeActive: false });
  });

  it('stops SpeedGauge and IntervalAvgCircle rAF loops whenever hidden', () => {
    // Hidden always sleeps, even during searching breath, severe pulse, or mid-spring
    expect(
      shouldSpeedGaugeContinueRaf({
        visible: false,
        reduced: false,
        severe: true,
        hasSpeed: false,
        settled: false,
      }),
    ).toBe(false);
    expect(
      shouldIntervalAvgContinueRaf({
        visible: false,
        reduced: false,
        severe: true,
        settled: false,
      }),
    ).toBe(false);

    // Visible keeps on-demand rAF behavior
    expect(
      shouldSpeedGaugeContinueRaf({
        visible: true,
        reduced: false,
        severe: false,
        hasSpeed: false,
        settled: true,
      }),
    ).toBe(true);
    expect(
      shouldSpeedGaugeContinueRaf({
        visible: true,
        reduced: false,
        severe: true,
        hasSpeed: true,
        settled: true,
      }),
    ).toBe(true);
    expect(
      shouldSpeedGaugeContinueRaf({
        visible: true,
        reduced: false,
        severe: false,
        hasSpeed: true,
        settled: true,
      }),
    ).toBe(false);
    expect(
      shouldIntervalAvgContinueRaf({
        visible: true,
        reduced: false,
        severe: true,
        settled: true,
      }),
    ).toBe(true);
    expect(
      shouldIntervalAvgContinueRaf({
        visible: true,
        reduced: false,
        severe: false,
        settled: true,
      }),
    ).toBe(false);
  });

  it('pauses TrafficLightCapsule 250ms ticker and flashing animation when inactive without clearing rows', () => {
    const now = Date.now();
    const flashingInfo: TrafficLightInfo = {
      distanceM: 120,
      timestampMs: now,
      phases: [{ state: 'FLASHING_YELLOW', countdownSec: 30, periodSec: 30 }],
      directions: [],
    };
    const farInfo: TrafficLightInfo = { ...flashingInfo, distanceM: 350 };

    expect(shouldTrafficLightTick(null, true)).toBe(false);
    expect(shouldTrafficLightTick(farInfo, true)).toBe(false);
    expect(shouldTrafficLightTick(flashingInfo, true)).toBe(true);
    expect(shouldTrafficLightTick(flashingInfo, false)).toBe(false);

    const activeHtml = renderToStaticMarkup(
      createElement(TrafficLightCapsule, {
        info: flashingInfo,
        active: true,
        colors: DARK_COLORS,
      }),
    );
    expect(activeHtml).toContain('黄闪');
    expect(activeHtml).toContain('slm-flashing-yellow');

    const inactiveHtml = renderToStaticMarkup(
      createElement(TrafficLightCapsule, {
        info: flashingInfo,
        active: false,
        colors: DARK_COLORS,
      }),
    );
    expect(inactiveHtml).toContain('黄闪');
    expect(inactiveHtml).not.toContain('slm-flashing-yellow');
  });
});

describe('Cruise track pruning and 1 Hz empty-camera lane progression', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('caps track to 12 points and prunes pre-turn points after >= 50 deg turn with 3 new-road points', () => {
    const makePt = (i: number, bearingDeg: number): GpsSample => ({
      ...createEmptyGpsSample(),
      latitude: 31.26 + i * 0.0001,
      longitude: 120.86,
      speedMps: 10,
      bearingDeg,
      accuracyM: 6,
      timestampMs: 1_700_000_000_000 + i * 1_000,
      elapsedMs: i * 1_000,
      hasFix: true,
      hasAccuracy: true,
      hasSpeed: true,
      hasBearing: true,
    });

    // 15 straight points -> capped to latest 12
    const longStraight = Array.from({ length: 15 }, (_, i) => makePt(i, 90));
    expect(pruneTrackAfterTurn(longStraight)).toHaveLength(MAX_CRUISE_TRACK_POINTS);

    // 4 points East (90 deg) + 2 points North (0 deg) -> not yet 3 new-road points, keeps all 6
    const twoAfterTurn = [
      makePt(0, 90),
      makePt(1, 90),
      makePt(2, 90),
      makePt(3, 90),
      makePt(4, 2),
      makePt(5, 0),
    ];
    expect(pruneTrackAfterTurn(twoAfterTurn)).toHaveLength(6);

    // 3rd consistent point North -> prunes pre-turn East points, keeping only the 3 new-road points
    const threeAfterTurn = [...twoAfterTurn, makePt(6, 358)];
    const pruned = pruneTrackAfterTurn(threeAfterTurn);
    expect(pruned).toHaveLength(3);
    expect(pruned.map((p) => p.bearingDeg)).toEqual([2, 0, 358]);
  });

  it('updates and evicts cruise lanes at 1 Hz even when camera_list is empty', async () => {
    vi.useFakeTimers();
    const baseLat = 31.26;
    const baseLng = 120.86;
    const stopLat = 31.2615;

    const mockFetch = vi.fn((input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/health')) {
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, configured: true }), { status: 200 }),
        );
      }
      if (url.includes('/api/cruise/')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              status: 0,
              message: 'ok',
              result: {
                routes: [
                  {
                    route_id: 'lane-only-route',
                    data_version: 'v1',
                    camera_list: [],
                    steps: [
                      {
                        path: `${baseLng},${baseLat};${baseLng},${stopLat}`,
                        guidance: {
                          visual_instructions: [
                            {
                              distance_to_origin: 150,
                              position: `${baseLng},${stopLat}`,
                              lane_info: [
                                {
                                  distance_to_gdpt: 120,
                                  position: `${baseLng},${baseLat + 0.0003}`,
                                  hide_distance_to_gdpt: 0,
                                  hide_position: `${baseLng},${stopLat}`,
                                  lanes: [
                                    { direction_highlight: [{ direction: 1, highlight: true }] },
                                    { direction_highlight: [{ direction: 4, highlight: false }] },
                                  ],
                                },
                              ],
                            },
                          ],
                        },
                      },
                    ],
                  },
                ],
              },
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });
    vi.stubGlobal('fetch', mockFetch);

    const provider = new WebCruiseProvider({ pollIntervalMs: 5_000 });
    provider.start();
    await vi.advanceTimersByTimeAsync(10);

    // Note: provider converts WGS-84 to GCJ-02 (~+0.0044 lng, -0.0019 lat in Jiangsu/Shanghai).
    // Feed WGS-84 near (31.262, 120.8555) so GCJ-02 lands just south of stopLat (31.2615, 120.86).
    const beforeSample: GpsSample = {
      ...createEmptyGpsSample(),
      latitude: 31.2622,
      longitude: 120.8555,
      speedMps: 10,
      bearingDeg: 0,
      accuracyM: 6,
      timestampMs: Date.now(),
      elapsedMs: performance.now(),
      hasFix: true,
      hasAccuracy: true,
      hasSpeed: true,
      hasBearing: true,
    };
    provider.updateLocation(beforeSample);
    await vi.advanceTimersByTimeAsync(50);

    expect(provider.getSnapshot().road.cameras).toHaveLength(0);
    expect(provider.getSnapshot().road.lanes.map((l) => l.directions)).toEqual([
      ['LEFT'],
      ['STRAIGHT'],
    ]);

    // Move ~80 m past the stop line on next 1 Hz tick without waiting for 30 s HTTP refresh -> lanes evict immediately
    await vi.advanceTimersByTimeAsync(1_000);
    provider.updateLocation({
      ...beforeSample,
      latitude: 31.2642,
      timestampMs: Date.now(),
      elapsedMs: performance.now(),
    });
    expect(provider.getSnapshot().road.lanes).toEqual([]);

    provider.stop();
  });
});

describe('CE-019 BrowseCarMarkerSmoother display-only linear interpolation', () => {
  it('interpolates plausible 1-2s driving steps linearly with clamped adaptive duration and continues smoothly mid-flight', () => {
    const smoother = new BrowseCarMarkerSmoother();
    const p0 = { lat: 31.26, lng: 120.86 };
    const p1 = { lat: 31.26015, lng: 120.86 }; // ~16.7 m north
    const p2 = { lat: 31.2603, lng: 120.86 }; // ~16.7 m further north

    // First fix snaps immediately
    expect(smoother.pushTarget(p0, 1_000, { reducedMotion: false, visible: true })).toEqual({
      position: p0,
      animating: false,
    });

    // 1000 ms later, 16.7 m north -> adaptive duration 1000 ms, starts at p0
    const step1 = smoother.pushTarget(p1, 2_000, { reducedMotion: false, visible: true });
    expect(step1.animating).toBe(true);
    expect(step1.position).toEqual(p0);
    expect(smoother.getDurationMs()).toBe(1_000);

    // Midpoint at t = 0.5 -> halfway between p0 and p1
    const mid = smoother.sample(2_500);
    expect(mid.animating).toBe(true);
    expect(mid.position.lat).toBeCloseTo(31.260075, 6);

    // New target arrives mid-flight at 2800 ms (gap 800 ms) -> continues from current interpolated lat (no backward snap)
    const step2 = smoother.pushTarget(p2, 2_800, { reducedMotion: false, visible: true });
    expect(step2.animating).toBe(true);
    expect(step2.position.lat).toBeCloseTo(31.26012, 6);
    expect(smoother.getDurationMs()).toBe(800);

    // Settles cleanly at end of duration
    const end = smoother.sample(3_600);
    expect(end.animating).toBe(false);
    expect(end.position).toEqual(p2);
  });

  it('snaps immediately on micro-jitter (<0.8m), teleport (>200m), >5s gap, reducedMotion, hidden view, and snapToTarget', () => {
    const smoother = new BrowseCarMarkerSmoother();
    const p0 = { lat: 31.26, lng: 120.86 };
    smoother.pushTarget(p0, 1_000, { reducedMotion: false, visible: true });

    // Micro-jitter (~0.2 m) snaps without animating
    const jitter = { lat: 31.260002, lng: 120.86 };
    expect(smoother.pushTarget(jitter, 2_000, { reducedMotion: false, visible: true })).toEqual({
      position: jitter,
      animating: false,
    });

    // Teleport (>200 m) snaps immediately
    const far = { lat: 31.265, lng: 120.86 }; // ~556 m
    expect(smoother.pushTarget(far, 3_000, { reducedMotion: false, visible: true })).toEqual({
      position: far,
      animating: false,
    });

    // Gap > 5 s snaps immediately even for a 15 m step
    const afterBg = { lat: 31.26515, lng: 120.86 };
    expect(smoother.pushTarget(afterBg, 9_500, { reducedMotion: false, visible: true })).toEqual({
      position: afterBg,
      animating: false,
    });

    // reducedMotion & hidden view snap immediately
    const next1 = { lat: 31.2653, lng: 120.86 };
    expect(smoother.pushTarget(next1, 10_500, { reducedMotion: true, visible: true })).toEqual({
      position: next1,
      animating: false,
    });
    const next2 = { lat: 31.26545, lng: 120.86 };
    expect(smoother.pushTarget(next2, 11_500, { reducedMotion: false, visible: false })).toEqual({
      position: next2,
      animating: false,
    });

    // Duration clamping: 200 ms gap -> 350 ms floor; 3000 ms gap -> 1500 ms ceiling
    const next3 = { lat: 31.2656, lng: 120.86 };
    expect(smoother.pushTarget(next3, 11_700, { reducedMotion: false, visible: true }).animating).toBe(true);
    expect(smoother.getDurationMs()).toBe(350);
    // snapToTarget settles active animation immediately on hide/background
    expect(smoother.snapToTarget(11_800)).toEqual(next3);
    expect(smoother.isAnimating()).toBe(false);

    const next4 = { lat: 31.26575, lng: 120.86 };
    expect(smoother.pushTarget(next4, 14_800, { reducedMotion: false, visible: true }).animating).toBe(true);
    expect(smoother.getDurationMs()).toBe(1_500);
  });
});
