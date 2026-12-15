import { describe, expect, it } from 'vitest';
import { AMAP_DEFAULT_ZOOM } from '../ui/components/AMapView';
import { MAP_DEFAULT_ZOOM } from '../ui/components/BaiduMapView';
import { computeMapRevealTransforms } from '../ui/components/MapTransitionLayer';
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
});
