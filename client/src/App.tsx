import { useEffect, useMemo, useRef, useState } from 'react';
import {
  type AppearanceMode,
  buildCruiseUiState,
  isCruiseSevereAlertActive,
} from './domain/cruiseUiState';
import { AccelSensorService } from './services/accelSensor';
import { AccelVoicePlayer } from './services/accelVoice';
import { WebCruiseProvider } from './services/cruiseProvider';
import { GeolocationService } from './services/geolocation';
import {
  type WebAppSettings,
  loadSettings,
  resolveDarkTheme,
  saveSettings,
} from './services/settingsStore';
import { WakeLockController } from './services/wakeLock';
import { MapTransitionLayer } from './ui/components/MapTransitionLayer';
import { SevereEdgeGlow } from './ui/components/SevereEdgeGlow';
import { AccelScreen } from './ui/screens/AccelScreen';
import { CruiseDemoScreen } from './ui/screens/CruiseDemoScreen';
import { DataServicesScreen } from './ui/screens/DataServicesScreen';
import { SettingsScreen } from './ui/screens/SettingsScreen';
import { DARK_COLORS, LIGHT_COLORS, prefersReducedMotion } from './ui/theme/tokens';

type SubRoute = 'settings' | 'data-services' | 'accel' | 'cruise-demo';

interface StackEntry {
  id: number;
  route: SubRoute;
  exiting: boolean;
}

const POP_EXIT_MS = 260;
const CONFIG_FETCH_TIMEOUT_MS = 8_000;
const CONFIG_RETRY_DELAY_MS = 2_500;

type ConfigLoadState = 'loading' | 'ready' | 'error';

interface PublicServerConfig {
  amapJsKey?: string;
  amapConfigured?: boolean;
  browserMapAk?: string;
}

declare global {
  interface Window {
    __VELORA_CONFIG__?: PublicServerConfig;
  }
}

function readBootstrappedConfig(): PublicServerConfig | null {
  if (typeof window === 'undefined') return null;
  const cfg = window.__VELORA_CONFIG__;
  return cfg && typeof cfg === 'object' ? cfg : null;
}

function useSystemDarkTheme(): boolean {
  const [dark, setDark] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return true;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => setDark(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  return dark;
}

export function App() {
  const [stack, setStack] = useState<StackEntry[]>([]);
  const [mapExpanded, setMapExpanded] = useState(false);
  const [settings, setSettings] = useState<WebAppSettings>(() => loadSettings());
  const [devUnlocked, setDevUnlocked] = useState(false);
  const bootstrappedConfig = useMemo(() => readBootstrappedConfig(), []);
  const [serverAmapJsKey, setServerAmapJsKey] = useState(
    () => (typeof bootstrappedConfig?.amapJsKey === 'string' ? bootstrappedConfig.amapJsKey.trim() : ''),
  );
  const [serverAmapConfigured, setServerAmapConfigured] = useState(
    () => Boolean(bootstrappedConfig?.amapConfigured),
  );
  const [serverBrowserMapAk, setServerBrowserMapAk] = useState(
    () =>
      typeof bootstrappedConfig?.browserMapAk === 'string'
        ? bootstrappedConfig.browserMapAk.trim()
        : '',
  );
  const [configState, setConfigState] = useState<ConfigLoadState>(() =>
    bootstrappedConfig ? 'ready' : 'loading',
  );

  const nextIdRef = useRef(0);
  const exitTimersRef = useRef<number[]>([]);

  const systemDark = useSystemDarkTheme();
  const isDark = resolveDarkTheme(settings.appearanceMode, systemDark);
  const colors = isDark ? DARK_COLORS : LIGHT_COLORS;

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
    let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      document.head.appendChild(meta);
    }
    meta.content = colors.bg;
  }, [isDark, colors.bg]);

  useEffect(() => {
    // Production HTML already inlines window.__VELORA_CONFIG__ — skip extra /api/config RTT.
    if (bootstrappedConfig) return;
    let cancelled = false;
    let retryTimer: number | null = null;
    let activeAbort: AbortController | null = null;

    const loadConfig = async (attempt: number) => {
      const controller = new AbortController();
      activeAbort = controller;
      const timeoutId = window.setTimeout(() => controller.abort(), CONFIG_FETCH_TIMEOUT_MS);
      try {
        const resp = await fetch('/api/config', {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = (await resp.json()) as {
          amapJsKey?: string;
          amapConfigured?: boolean;
          browserMapAk?: string;
        } | null;
        if (!cancelled && data) {
          if (typeof data.amapJsKey === 'string') {
            setServerAmapJsKey(data.amapJsKey.trim());
          }
          if (typeof data.amapConfigured === 'boolean') {
            setServerAmapConfigured(data.amapConfigured);
          }
          if (typeof data.browserMapAk === 'string') {
            setServerBrowserMapAk(data.browserMapAk.trim());
          }
        }
        if (!cancelled) {
          setConfigState('ready');
        }
      } catch {
        if (cancelled) return;
        if (attempt === 0) {
          retryTimer = window.setTimeout(() => {
            if (!cancelled) void loadConfig(1);
          }, CONFIG_RETRY_DELAY_MS);
        } else {
          // Offline or unreachable after retry: settle so map falls back cleanly to MapBackdrop
          setConfigState('error');
        }
      } finally {
        window.clearTimeout(timeoutId);
        if (activeAbort === controller) {
          activeAbort = null;
        }
      }
    };

    void loadConfig(0);
    return () => {
      cancelled = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      activeAbort?.abort();
    };
  }, [bootstrappedConfig]);

  useEffect(() => {
    return () => {
      for (const timer of exitTimersRef.current) {
        window.clearTimeout(timer);
      }
      exitTimersRef.current = [];
    };
  }, []);

  const activeEntries = stack.filter((entry) => !entry.exiting);

  const pushRoute = (next: SubRoute) => {
    setStack((prev) => {
      const topActive = [...prev].reverse().find((entry) => !entry.exiting);
      if (topActive?.route === next) return prev;
      return [...prev, { id: ++nextIdRef.current, route: next, exiting: false }];
    });
  };

  const popRoute = () => {
    setStack((prev) => {
      let targetIdx = -1;
      for (let i = prev.length - 1; i >= 0; i--) {
        if (!prev[i].exiting) {
          targetIdx = i;
          break;
        }
      }
      if (targetIdx < 0) return prev;
      const poppedId = prev[targetIdx].id;
      if (prefersReducedMotion()) {
        return prev.filter((entry) => entry.id !== poppedId);
      }
      const timer = window.setTimeout(() => {
        setStack((cur) => cur.filter((entry) => entry.id !== poppedId));
      }, POP_EXIT_MS);
      exitTimersRef.current.push(timer);
      return prev.map((entry) =>
        entry.id === poppedId ? { ...entry, exiting: true } : entry,
      );
    });
  };

  const geoRef = useRef<GeolocationService | null>(null);
  const cruiseRef = useRef<WebCruiseProvider | null>(null);
  const wakeLockRef = useRef<WakeLockController | null>(null);
  const accelSensorProbeRef = useRef<AccelSensorService | null>(null);
  const accelVoiceRef = useRef<AccelVoicePlayer | null>(null);

  if (!geoRef.current) geoRef.current = new GeolocationService();
  if (!cruiseRef.current) cruiseRef.current = new WebCruiseProvider();
  if (!wakeLockRef.current) wakeLockRef.current = new WakeLockController();
  if (!accelSensorProbeRef.current) accelSensorProbeRef.current = new AccelSensorService();
  if (!accelVoiceRef.current) accelVoiceRef.current = new AccelVoicePlayer();

  useEffect(() => {
    const player = accelVoiceRef.current!;
    player.attachAutoUnlock();
    return () => player.dispose();
  }, []);

  const [geoSnap, setGeoSnap] = useState(() => geoRef.current!.getSnapshot());
  const [cruiseSnap, setCruiseSnap] = useState(() => cruiseRef.current!.getSnapshot());

  useEffect(() => {
    const geo = geoRef.current!;
    const cruise = cruiseRef.current!;
    const unsubGeo = geo.subscribe((snap) => {
      setGeoSnap(snap);
      cruise.updateLocation(snap.sample);
    });
    const unsubCruise = cruise.subscribe(setCruiseSnap);

    cruise.start();
    geo.start(() => {
      cruise.resetSession();
    });

    return () => {
      unsubGeo();
      unsubCruise();
      geo.stop();
      cruise.stop();
    };
  }, []);

  useEffect(() => {
    cruiseRef.current?.setCustomServerAk(settings.customServerAk);
  }, [settings.customServerAk]);

  useEffect(() => {
    const wl = wakeLockRef.current!;
    wl.setEnabled(settings.keepScreenOn);
    return () => wl.dispose();
  }, [settings.keepScreenOn]);

  const updateSettings = (patch: Partial<WebAppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  };

  const handleToggleAccelAssist = async (desired: boolean) => {
    if (!desired) {
      updateSettings({ accelAssistEnabled: false });
      return;
    }
    const granted = await accelSensorProbeRef.current!.requestPermission();
    updateSettings({ accelAssistEnabled: granted });
  };

  const cruiseState = useMemo(
    () =>
      buildCruiseUiState({
        road: cruiseSnap.road,
        gps: geoSnap.sample,
        status: geoSnap.status,
        settings,
        serviceStatus: cruiseSnap.serviceStatus,
      }),
    [cruiseSnap.road, cruiseSnap.serviceStatus, geoSnap.sample, geoSnap.status, settings],
  );

  const effectiveBrowserMapAk = settings.customBrowserMapAk.trim() || serverBrowserMapAk;
  const shellVisible = activeEntries.length === 0;
  const severeActive =
    shellVisible && cruiseState.showSpeed && isCruiseSevereAlertActive(cruiseState);

  const renderSubRoute = (subRoute: SubRoute) => {
    if (subRoute === 'settings') {
      return (
        <SettingsScreen
          settings={settings}
          serviceStatus={cruiseSnap.serviceStatus}
          serverDefaultAkConfigured={cruiseSnap.serverDefaultAkConfigured}
          devUnlocked={devUnlocked}
          colors={colors}
          onThreshold={(thresholdPct) => updateSettings({ thresholdPct })}
          onKeepScreenOn={(keepScreenOn) => updateSettings({ keepScreenOn })}
          onAppearanceMode={(appearanceMode: AppearanceMode) => updateSettings({ appearanceMode })}
          onAccelVoiceId={(accelVoiceId) => updateSettings({ accelVoiceId })}
          onToggleAccelAssist={(enabled) => void handleToggleAccelAssist(enabled)}
          onOpenAccel={() => {
            // Unlock Web Audio synchronously inside the iOS Safari user tap gesture
            accelVoiceRef.current?.unlock();
            pushRoute('accel');
          }}
          onOpenDataServices={() => pushRoute('data-services')}
          onUnlockDev={() => setDevUnlocked(true)}
          onOpenCruiseDemo={() => pushRoute('cruise-demo')}
          onClose={popRoute}
        />
      );
    }
    if (subRoute === 'data-services') {
      return (
        <DataServicesScreen
          customServerAk={settings.customServerAk}
          serverDefaultAkConfigured={cruiseSnap.serverDefaultAkConfigured}
          customBrowserMapAk={settings.customBrowserMapAk}
          serverBrowserMapAkConfigured={serverBrowserMapAk.length > 0}
          serverAmapConfigured={serverAmapConfigured}
          configLoading={configState === 'loading'}
          serviceStatus={cruiseSnap.serviceStatus}
          colors={colors}
          onSaveCustomAk={(customServerAk) => updateSettings({ customServerAk })}
          onResetCustomAk={() => updateSettings({ customServerAk: '' })}
          onSaveCustomBrowserMapAk={(customBrowserMapAk) => updateSettings({ customBrowserMapAk })}
          onResetCustomBrowserMapAk={() => updateSettings({ customBrowserMapAk: '' })}
          onBack={popRoute}
        />
      );
    }
    if (subRoute === 'accel') {
      return (
        <AccelScreen
          gpsSample={geoSnap.sample}
          locationPermission={geoSnap.permission}
          voiceEnabled={settings.accelVoiceEnabled}
          voiceId={settings.accelVoiceId}
          assistEnabled={settings.accelAssistEnabled}
          devUnlocked={devUnlocked}
          voicePlayer={accelVoiceRef.current!}
          colors={colors}
          onToggleVoice={(accelVoiceEnabled) => updateSettings({ accelVoiceEnabled })}
          onBack={popRoute}
        />
      );
    }
    return (
      <CruiseDemoScreen
        thresholdPct={settings.thresholdPct}
        colors={colors}
        onExit={popRoute}
      />
    );
  };

  return (
    <main className="slm-route-shell">
      {/* Persistent Cruise + Map shell stays mounted so map & gauge never lose state across transitions */}
      <div
        className={`slm-route-layer slm-route-base${activeEntries.length > 0 ? ' slm-route-base-recessed' : ''}`}
        style={{ zIndex: 10 }}
      >
        <MapTransitionLayer
          cruiseState={cruiseState}
          gpsSample={geoSnap.sample}
          amapJsKey={serverAmapJsKey}
          amapConfigured={serverAmapConfigured}
          browserMapAk={effectiveBrowserMapAk}
          configLoading={configState === 'loading' && settings.customBrowserMapAk.trim().length === 0}
          shellVisible={shellVisible}
          darkMap={isDark}
          trafficEnabled={settings.mapTrafficEnabled}
          mapExpanded={mapExpanded}
          colors={colors}
          onExpandMap={() => setMapExpanded(true)}
          onCollapseMap={() => setMapExpanded(false)}
          onToggleTraffic={() => updateSettings({ mapTrafficEnabled: !settings.mapTrafficEnabled })}
          onOpenSettings={() => pushRoute('settings')}
        />

        {geoSnap.permission === 'denied' && !mapExpanded && (
          <div
            style={{
              position: 'fixed',
              left: 0,
              right: 0,
              bottom: 'calc(env(safe-area-inset-bottom, 0px) + 16px)',
              display: 'flex',
              justifyContent: 'center',
              zIndex: 35,
              pointerEvents: 'none',
            }}
          >
            <div
              className="slm-floating-card-strong slm-capsule-enter"
              style={{
                borderRadius: '999px',
                padding: '8px 10px 8px 16px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '12px',
                pointerEvents: 'auto',
              }}
            >
              <span style={{ fontSize: '13px', fontWeight: 500, color: colors.text, whiteSpace: 'nowrap' }}>
                需要位置权限
              </span>
              <button
                type="button"
                onClick={() => geoRef.current?.requestRetry()}
                className="slm-pressable"
                style={{
                  border: 'none',
                  borderRadius: '999px',
                  backgroundColor: colors.accentDim,
                  color: colors.accent,
                  padding: '6px 12px',
                  fontSize: '12px',
                  fontWeight: 600,
                  whiteSpace: 'nowrap',
                }}
              >
                重试
              </button>
            </div>
          </div>
        )}

        <SevereEdgeGlow active={severeActive} colors={colors} />
      </div>

      {/* Active and exiting GPU-composited subpage stack (stable keys preserve state during slide-out) */}
      {stack.map((entry, idx) => {
        const topActiveId = activeEntries[activeEntries.length - 1]?.id ?? -1;
        const isRecessed = !entry.exiting && entry.id !== topActiveId;
        const cls = entry.exiting
          ? 'slm-route-layer slm-route-overlay slm-page-exit'
          : `slm-route-layer slm-route-overlay slm-route-base slm-page-enter${isRecessed ? ' slm-route-base-recessed' : ''}`;
        return (
          <div key={entry.id} className={cls} style={{ zIndex: 45 + idx * 2 }}>
            {renderSubRoute(entry.route)}
          </div>
        );
      })}
    </main>
  );
}
