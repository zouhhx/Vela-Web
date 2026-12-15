import { type LatLng, wgs84ToGcj02 } from '../domain/coordUtil';

export type NavPlatform = 'ios' | 'android' | 'other';

export interface ExternalNavOption {
  id: 'system' | 'apple' | 'amap' | 'baidu';
  label: string;
  url: string;
  openInNewTab?: boolean;
}

/**
 * Detects mobile OS for choosing appropriate native navigation URL schemes.
 * Web sandboxes cannot enumerate installed apps; Android's `geo:` delegates
 * selection to the OS chooser, while iOS surfaces standard native map schemes.
 */
export function detectNavPlatform(
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '',
  maxTouchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints ?? 0 : 0,
): NavPlatform {
  const ua = userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  if (/Macintosh/i.test(ua) && maxTouchPoints > 1) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'other';
}

export function buildExternalNavOptions(
  platform: NavPlatform,
  wgsPos: LatLng | null,
): ExternalNavOption[] {
  const validPos =
    wgsPos !== null &&
    Number.isFinite(wgsPos.lat) &&
    Number.isFinite(wgsPos.lng) &&
    !(wgsPos.lat === 0 && wgsPos.lng === 0);

  if (platform === 'ios') {
    const gcj = validPos ? wgs84ToGcj02(wgsPos.lat, wgsPos.lng) : null;
    return [
      {
        id: 'apple',
        label: 'Apple 地图',
        url: gcj ? `maps://?ll=${gcj.lat.toFixed(6)},${gcj.lng.toFixed(6)}` : 'maps://',
      },
      {
        id: 'amap',
        label: '高德地图',
        url: 'iosamap://rootmap?sourceApplication=Velora',
      },
      {
        id: 'baidu',
        label: '百度地图',
        url: 'baidumap://map?src=velora.web',
      },
    ];
  }

  if (platform === 'android') {
    const geoUrl = validPos
      ? `geo:${wgsPos.lat.toFixed(6)},${wgsPos.lng.toFixed(6)}`
      : 'geo:0,0?q=';
    return [
      {
        id: 'system',
        label: '系统导航应用',
        url: geoUrl,
      },
      {
        id: 'amap',
        label: '高德地图',
        url: 'androidamap://rootmap?sourceApplication=Velora',
      },
      {
        id: 'baidu',
        label: '百度地图',
        url: 'baidumap://map?src=velora.web',
      },
    ];
  }

  return [
    {
      id: 'amap',
      label: '高德地图',
      url: 'https://ditu.amap.com/',
      openInNewTab: true,
    },
    {
      id: 'baidu',
      label: '百度地图',
      url: 'https://map.baidu.com/',
      openInNewTab: true,
    },
  ];
}

export function launchExternalNav(option: ExternalNavOption): void {
  if (typeof window === 'undefined') return;
  if (option.openInNewTab) {
    window.open(option.url, '_blank', 'noopener,noreferrer');
    return;
  }
  window.location.href = option.url;
}
