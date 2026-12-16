import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyGpsSample, type GpsSample } from '../domain/models';
import { AMAP_DEFAULT_ZOOM } from '../ui/components/AMapView';
import { MAP_DEFAULT_ZOOM } from '../ui/components/BaiduMapView';
import {
  computeMapRevealTransforms,
  selectMapEngine,
} from '../ui/components/MapTransitionLayer';
import { WebCruiseProvider } from './cruiseProvider';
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

    // Advance past CruiseRequestPolicy's 30s moving interval, then feed fresh fix -> recovers cleanly to ACTIVE
    await vi.advanceTimersByTimeAsync(30_000);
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
