import { useState } from 'react';
import {
  type ServiceHealth,
  type ServiceStatus,
  serviceHealthLabel,
} from '../../domain/models';
import { maskSecret } from '../../services/settingsStore';
import { SlmDialog, SlmTopBar } from '../components/SlmControls';
import type { SlmColors } from '../theme/tokens';

export interface DataServicesScreenProps {
  customServerAk: string;
  serverDefaultAkConfigured: boolean;
  customBrowserMapAk: string;
  serverBrowserMapAkConfigured: boolean;
  serverAmapConfigured?: boolean;
  configLoading?: boolean;
  serviceStatus: ServiceStatus;
  colors: SlmColors;
  onSaveCustomAk: (ak: string) => void;
  onResetCustomAk: () => void;
  onSaveCustomBrowserMapAk: (ak: string) => void;
  onResetCustomBrowserMapAk: () => void;
  onBack: () => void;
}

function healthColor(health: ServiceHealth, colors: SlmColors): string {
  switch (health) {
    case 'ACTIVE':
      return colors.green;
    case 'EXPIRED':
    case 'QUOTA':
      return colors.red;
    case 'UNAVAILABLE':
      return colors.amber;
    case 'CONNECTING':
      return colors.accent;
    default:
      return colors.dim;
  }
}

/**
 * 1:1 port of Android DataServicesPage (SettingsScreen.kt) scoped to Web Scheme A:
 * Optional local Server AK override (stored in localStorage) + truthful service status.
 */
export function DataServicesScreen({
  customServerAk,
  serverDefaultAkConfigured,
  customBrowserMapAk,
  serverBrowserMapAkConfigured,
  serverAmapConfigured = false,
  configLoading = false,
  serviceStatus,
  colors,
  onSaveCustomAk,
  onResetCustomAk,
  onSaveCustomBrowserMapAk,
  onResetCustomBrowserMapAk,
  onBack,
}: DataServicesScreenProps) {
  const [editingTarget, setEditingTarget] = useState<'server' | 'browser' | null>(null);
  const [draftAk, setDraftAk] = useState('');
  const [confirmResetTarget, setConfirmResetTarget] = useState<'server' | 'browser' | null>(null);

  const hasCustomServer = customServerAk.trim().length > 0;
  const serverAkSummary = hasCustomServer
    ? maskSecret(customServerAk)
    : serverDefaultAkConfigured
      ? '服务器内置'
      : '未配置';

  const hasCustomBrowser = customBrowserMapAk.trim().length > 0;
  const browserAkSummary = hasCustomBrowser
    ? maskSecret(customBrowserMapAk)
    : serverBrowserMapAkConfigured
      ? '服务器内置'
      : '未配置';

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
      <SlmTopBar title="数据服务与密钥" onBack={onBack} colors={colors} />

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
        <section style={{ width: '100%' }}>
          <div
            style={{
              paddingLeft: '16px',
              paddingBottom: '6px',
              fontSize: '12px',
              fontWeight: 500,
              color: colors.muted,
            }}
          >
            密钥配置
          </div>
          <div
            style={{
              borderRadius: '20px',
              backgroundColor: colors.surface,
              border: `0.5px solid ${colors.hairline}`,
              overflow: 'hidden',
            }}
          >
            <KeyRow
              title="服务端 AK"
              summary={serverAkSummary}
              active={hasCustomServer || serverDefaultAkConfigured}
              hasCustom={hasCustomServer}
              colors={colors}
              onReset={() => setConfirmResetTarget('server')}
              onEdit={() => {
                setDraftAk('');
                setEditingTarget('server');
              }}
            />
            <div style={{ height: '0.5px', margin: '0 16px', backgroundColor: colors.hairline }} />
            <KeyRow
              title="地图 AK（浏览器端）"
              summary={browserAkSummary}
              active={hasCustomBrowser || serverBrowserMapAkConfigured}
              hasCustom={hasCustomBrowser}
              colors={colors}
              onReset={() => setConfirmResetTarget('browser')}
              onEdit={() => {
                setDraftAk('');
                setEditingTarget('browser');
              }}
            />
          </div>
        </section>

        <section style={{ width: '100%' }}>
          <div
            style={{
              paddingLeft: '16px',
              paddingBottom: '6px',
              fontSize: '12px',
              fontWeight: 500,
              color: colors.muted,
            }}
          >
            服务状态
          </div>
          <div
            style={{
              borderRadius: '20px',
              backgroundColor: colors.surface,
              border: `0.5px solid ${colors.hairline}`,
              overflow: 'hidden',
            }}
          >
            <StatusRow
              title="底图引擎"
              label={
                configLoading && !hasCustomBrowser
                  ? '检查中'
                  : serverAmapConfigured
                    ? '高德 JS API 2.0'
                    : hasCustomBrowser || serverBrowserMapAkConfigured
                      ? '百度 BMapGL'
                      : '未配置'
              }
              dotColor={
                configLoading && !hasCustomBrowser
                  ? colors.accent
                  : serverAmapConfigured || hasCustomBrowser || serverBrowserMapAkConfigured
                    ? colors.green
                    : colors.dim
              }
              colors={colors}
            />
            <div style={{ height: '0.5px', margin: '0 16px', backgroundColor: colors.hairline }} />
            <StatusRow
              title="HTTP 巡航"
              label={serviceHealthLabel(serviceStatus.cruise)}
              dotColor={healthColor(serviceStatus.cruise, colors)}
              colors={colors}
            />
            <div style={{ height: '0.5px', margin: '0 16px', backgroundColor: colors.hairline }} />
            <StatusRow
              title="超视距"
              label="预留（未启用）"
              dotColor={colors.dim}
              colors={colors}
            />
            <div style={{ height: '0.5px', margin: '0 16px', backgroundColor: colors.hairline }} />
            <StatusRow
              title="红绿灯"
              label="预留（未启用）"
              dotColor={colors.dim}
              colors={colors}
            />
          </div>
        </section>
      </div>

      {editingTarget !== null && (
        <SlmDialog
          title={editingTarget === 'server' ? '服务端 AK' : '地图 AK（浏览器端）'}
          onDismiss={() => setEditingTarget(null)}
          confirmLabel="保存"
          confirmEnabled={draftAk.trim().length > 0}
          colors={colors}
          onConfirm={() => {
            const val = draftAk.trim();
            if (val) {
              if (editingTarget === 'server') {
                onSaveCustomAk(val);
              } else {
                onSaveCustomBrowserMapAk(val);
              }
            }
            setDraftAk('');
            setEditingTarget(null);
          }}
        >
          <input
            type="password"
            value={draftAk}
            onChange={(e) => setDraftAk(e.target.value)}
            placeholder={editingTarget === 'server' ? '粘贴服务端 AK' : '粘贴浏览器端地图 AK'}
            autoFocus
            style={{
              width: '100%',
              height: '44px',
              borderRadius: '14px',
              border: `0.5px solid ${colors.hairlineStrong}`,
              backgroundColor: colors.surface2,
              color: colors.text,
              padding: '0 12px',
              fontSize: '14px',
              outline: 'none',
            }}
          />
        </SlmDialog>
      )}

      {confirmResetTarget !== null && (
        <SlmDialog
          title={confirmResetTarget === 'server' ? '恢复内置服务端 AK' : '恢复内置地图 AK'}
          onDismiss={() => setConfirmResetTarget(null)}
          confirmLabel="恢复"
          colors={colors}
          onConfirm={() => {
            if (confirmResetTarget === 'server') {
              onResetCustomAk();
            } else {
              onResetCustomBrowserMapAk();
            }
            setConfirmResetTarget(null);
          }}
        >
          <div style={{ fontSize: '14px', lineHeight: '20px', color: colors.muted }}>
            清除本机覆盖并恢复服务器内置配置。
          </div>
        </SlmDialog>
      )}
    </div>
  );
}

function KeyRow({
  title,
  summary,
  active,
  hasCustom,
  colors,
  onReset,
  onEdit,
}: {
  title: string;
  summary: string;
  active: boolean;
  hasCustom: boolean;
  colors: SlmColors;
  onReset: () => void;
  onEdit: () => void;
}) {
  return (
    <div
      style={{
        padding: '12px 16px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '10px',
      }}
    >
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: '14px', fontWeight: 500, color: colors.text }}>{title}</div>
        <div
          className="slm-tabular"
          style={{
            marginTop: '2px',
            fontSize: '12px',
            color: active ? colors.muted : colors.dim,
          }}
        >
          {summary}
        </div>
      </div>
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
        {hasCustom && (
          <button
            type="button"
            onClick={onReset}
            className="slm-pressable"
            style={{
              minHeight: '32px',
              borderRadius: '999px',
              border: 'none',
              backgroundColor: colors.surface2,
              color: colors.muted,
              padding: '0 12px',
              fontSize: '12px',
              fontWeight: 600,
            }}
          >
            恢复
          </button>
        )}
        <button
          type="button"
          onClick={onEdit}
          className="slm-pressable"
          style={{
            minHeight: '32px',
            borderRadius: '999px',
            border: 'none',
            backgroundColor: colors.accentDim,
            color: colors.accent,
            padding: '0 12px',
            fontSize: '12px',
            fontWeight: 600,
          }}
        >
          {hasCustom ? '修改' : '覆盖'}
        </button>
      </div>
    </div>
  );
}

function StatusRow({
  title,
  label,
  dotColor,
  colors,
}: {
  title: string;
  label: string;
  dotColor: string;
  colors: SlmColors;
}) {
  return (
    <div
      style={{
        padding: '13px 16px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '8px',
      }}
    >
      <span style={{ fontSize: '14px', fontWeight: 500, color: colors.text }}>{title}</span>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
        <span
          style={{
            width: '7px',
            height: '7px',
            borderRadius: '50%',
            backgroundColor: dotColor,
          }}
        />
        <span style={{ fontSize: '12px', color: colors.muted }}>{label}</span>
      </span>
    </div>
  );
}
