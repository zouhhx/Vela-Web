import { useRef, useState } from 'react';
import type { AppearanceMode } from '../../domain/cruiseUiState';
import type { ServiceStatus } from '../../domain/models';
import { ACCEL_VOICE_OPTIONS } from '../../services/accelVoice';
import {
  THRESHOLD_OPTIONS,
  type WebAppSettings,
} from '../../services/settingsStore';
import {
  SlmSegmented,
  SlmSwitch,
  SlmToast,
  SlmTopBar,
} from '../components/SlmControls';
import type { SlmColors } from '../theme/tokens';

const GITHUB_URL = 'https://github.com/zouhhx/Vela-Web';
const GITHUB_LABEL = 'github.com/zouhhx/Vela-Web';
const APP_VERSION = 'v0.3.0';
const DEV_TAP_THRESHOLD = 7;
const DEV_TAP_WINDOW_MS = 3_000;

const THRESHOLD_LABELS = THRESHOLD_OPTIONS.map((v) => `+${v}%`);
const APPEARANCE_MODES: readonly AppearanceMode[] = ['system', 'light', 'dark'];
const APPEARANCE_LABELS = ['跟随系统', '浅色模式', '深色模式'] as const;
const VOICE_LABELS = ACCEL_VOICE_OPTIONS.map((v) => v.label);

export interface SettingsScreenProps {
  settings: WebAppSettings;
  serviceStatus: ServiceStatus;
  serverDefaultAkConfigured: boolean;
  devUnlocked: boolean;
  colors: SlmColors;
  onThreshold: (v: number) => void;
  onKeepScreenOn: (v: boolean) => void;
  onAppearanceMode: (v: AppearanceMode) => void;
  onAccelVoiceId: (voiceId: string) => void;
  onToggleAccelAssist: (enabled: boolean) => void;
  onOpenAccel: () => void;
  onOpenDataServices: () => void;
  onUnlockDev: () => void;
  onOpenCruiseDemo: () => void;
  onClose: () => void;
}

function serviceDotColor(
  status: ServiceStatus,
  hasAnyAk: boolean,
  colors: SlmColors,
): string {
  if (!hasAnyAk || status.cruise === 'UNCONFIGURED') return colors.dim;
  if (status.cruise === 'ACTIVE') return colors.green;
  if (status.cruise === 'EXPIRED' || status.cruise === 'QUOTA') return colors.red;
  if (status.cruise === 'UNAVAILABLE') return colors.amber;
  return colors.muted;
}

/**
 * Minimalist Settings aligned with Android v3.1.1 (Web Scheme A).
 * Version label 7-tap gesture (3 s reset window) unlocks hidden demo modes.
 */
export function SettingsScreen({
  settings,
  serviceStatus,
  serverDefaultAkConfigured,
  devUnlocked,
  colors,
  onThreshold,
  onKeepScreenOn,
  onAppearanceMode,
  onAccelVoiceId,
  onToggleAccelAssist,
  onOpenAccel,
  onOpenDataServices,
  onUnlockDev,
  onOpenCruiseDemo,
  onClose,
}: SettingsScreenProps) {
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const tapCountRef = useRef(0);
  const lastTapAtRef = useRef(0);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 1800);
  };

  const handleVersionTap = () => {
    if (devUnlocked) return;
    const now = Date.now();
    tapCountRef.current =
      now - lastTapAtRef.current > DEV_TAP_WINDOW_MS ? 1 : tapCountRef.current + 1;
    lastTapAtRef.current = now;
    if (tapCountRef.current >= DEV_TAP_THRESHOLD) {
      tapCountRef.current = 0;
      onUnlockDev();
      showToast('开发者选项已开启');
    } else if (tapCountRef.current >= DEV_TAP_THRESHOLD - 2) {
      showToast(`再点 ${DEV_TAP_THRESHOLD - tapCountRef.current} 次开启开发者选项`);
    }
  };

  const hasAnyAk = settings.customServerAk.trim().length > 0 || serverDefaultAkConfigured;
  const voiceIdx = Math.max(
    0,
    ACCEL_VOICE_OPTIONS.findIndex((v) => v.id === settings.accelVoiceId),
  );

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        backgroundColor: colors.bg,
        display: 'flex',
        flexDirection: 'column',
        paddingTop: 'env(safe-area-inset-top, 0px)',
        paddingBottom: 'env(safe-area-inset-bottom, 0px)',
      }}
    >
      <SlmTopBar title="设置" onBack={onClose} colors={colors} />

      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '6px 16px 24px',
          display: 'flex',
          flexDirection: 'column',
          gap: '20px',
          maxWidth: '560px',
          width: '100%',
          margin: '0 auto',
        }}
      >
        <SettingsSection title="提醒" colors={colors}>
          <div style={{ padding: '13px 16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <span style={{ fontSize: '14px', fontWeight: 500, color: colors.text }}>超速阈值</span>
            <SlmSegmented
              options={THRESHOLD_LABELS}
              selectedIndex={Math.max(
                0,
                (THRESHOLD_OPTIONS as readonly number[]).indexOf(settings.thresholdPct),
              )}
              onSelect={(idx) => onThreshold(THRESHOLD_OPTIONS[idx])}
              colors={colors}
            />
          </div>
        </SettingsSection>

        <SettingsSection title="显示" colors={colors}>
          <div
            style={{
              padding: '5px 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <span style={{ fontSize: '14px', fontWeight: 500, color: colors.text }}>
              保持屏幕常亮
            </span>
            <SlmSwitch
              checked={settings.keepScreenOn}
              onChange={onKeepScreenOn}
              label="保持屏幕常亮"
              colors={colors}
            />
          </div>
          <SettingsDivider colors={colors} />
          <div style={{ padding: '13px 16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <span style={{ fontSize: '14px', fontWeight: 500, color: colors.text }}>外观模式</span>
            <SlmSegmented
              options={APPEARANCE_LABELS}
              selectedIndex={Math.max(0, APPEARANCE_MODES.indexOf(settings.appearanceMode))}
              onSelect={(idx) => onAppearanceMode(APPEARANCE_MODES[idx])}
              colors={colors}
            />
          </div>
        </SettingsSection>

        <SettingsSection title="工具与服务" colors={colors}>
          <NavRow title="零百加速" onClick={onOpenAccel} colors={colors} />
          <SettingsDivider colors={colors} />
          <div style={{ padding: '13px 16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <span style={{ fontSize: '14px', fontWeight: 500, color: colors.text }}>零百音色</span>
            <SlmSegmented
              options={VOICE_LABELS}
              selectedIndex={voiceIdx}
              onSelect={(idx) => onAccelVoiceId(ACCEL_VOICE_OPTIONS[idx].id)}
              colors={colors}
            />
          </div>
          <SettingsDivider colors={colors} />
          <div
            style={{
              padding: '5px 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <span style={{ fontSize: '14px', fontWeight: 500, color: colors.text }}>
              加速度计辅助
            </span>
            <SlmSwitch
              checked={settings.accelAssistEnabled}
              onChange={onToggleAccelAssist}
              label="加速度计辅助"
              colors={colors}
            />
          </div>
          <SettingsDivider colors={colors} />
          <NavRow
            title="数据服务与密钥"
            statusColor={serviceDotColor(serviceStatus, hasAnyAk, colors)}
            onClick={onOpenDataServices}
            colors={colors}
          />
        </SettingsSection>

        <SettingsSection title="关于" colors={colors}>
          <div
            style={{
              padding: '13px 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <span style={{ fontSize: '14px', fontWeight: 500, color: colors.text }}>Vela</span>
            <button
              type="button"
              data-testid="version-tap-target"
              onClick={handleVersionTap}
              className="slm-pressable slm-tabular"
              style={{
                border: 'none',
                background: 'transparent',
                padding: '4px 0 4px 12px',
                fontSize: '12px',
                color: colors.muted,
              }}
            >
              {APP_VERSION}
            </button>
          </div>
          <SettingsDivider colors={colors} />
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noreferrer"
            className="slm-pressable"
            style={{
              padding: '13px 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              textDecoration: 'none',
              gap: '8px',
            }}
          >
            <span style={{ fontSize: '14px', fontWeight: 500, color: colors.text }}>GitHub</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <span style={{ fontSize: '12px', color: colors.accent }}>{GITHUB_LABEL}</span>
              <RowChevron color={colors.dim} />
            </span>
          </a>
        </SettingsSection>

        {devUnlocked && (
          <SettingsSection title="开发者选项" colors={colors}>
            <NavRow title="主页巡航效果演示" onClick={onOpenCruiseDemo} colors={colors} />
          </SettingsSection>
        )}
      </div>

      <SlmToast message={toastMsg} colors={colors} />
    </div>
  );
}

function NavRow({
  title,
  statusColor,
  onClick,
  colors,
}: {
  title: string;
  statusColor?: string;
  onClick: () => void;
  colors: SlmColors;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="slm-pressable"
      style={{
        width: '100%',
        border: 'none',
        background: 'transparent',
        padding: '13px 16px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '8px',
      }}
    >
      <span style={{ fontSize: '14px', fontWeight: 500, color: colors.text }}>{title}</span>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
        {statusColor && (
          <span
            style={{
              width: '7px',
              height: '7px',
              borderRadius: '50%',
              backgroundColor: statusColor,
            }}
          />
        )}
        <RowChevron color={colors.dim} />
      </span>
    </button>
  );
}

function SettingsSection({
  title,
  colors,
  children,
}: {
  title: string;
  colors: SlmColors;
  children: React.ReactNode;
}) {
  return (
    <section style={{ width: '100%' }}>
      <div
        style={{
          paddingLeft: '16px',
          paddingBottom: '6px',
          fontSize: '12px',
          lineHeight: '16px',
          fontWeight: 500,
          color: colors.muted,
        }}
      >
        {title}
      </div>
      <div
        style={{
          borderRadius: '20px',
          backgroundColor: colors.surface,
          border: `0.5px solid ${colors.hairline}`,
          overflow: 'hidden',
        }}
      >
        {children}
      </div>
    </section>
  );
}

function SettingsDivider({ colors }: { colors: SlmColors }) {
  return (
    <div
      style={{
        height: '0.5px',
        margin: '0 16px',
        backgroundColor: colors.hairline,
      }}
    />
  );
}

function RowChevron({ color }: { color: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M5.8 3.5L10.5 8L5.8 12.5"
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
