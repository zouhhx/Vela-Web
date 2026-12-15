import type { SlmColors } from '../theme/tokens';

export function SettingsButton({
  onClick,
  colors,
}: {
  onClick: () => void;
  colors: SlmColors;
}) {
  return (
    <button
      type="button"
      aria-label="设置"
      onClick={onClick}
      className="slm-floating-card-strong slm-pressable"
      style={{
        width: '44px',
        height: '44px',
        borderRadius: '50%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 0,
        color: colors.text,
      }}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.8" />
        <path
          d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 .92-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51.92H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}

export function SlmTopBar({
  title,
  onBack,
  colors,
  trailing,
}: {
  title: string;
  onBack: () => void;
  colors: SlmColors;
  trailing?: React.ReactNode;
}) {
  return (
    <header
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        padding: '12px 16px',
        flexShrink: 0,
      }}
    >
      <button
        type="button"
        aria-label="返回"
        onClick={onBack}
        className="slm-floating-card-strong slm-pressable"
        style={{
          width: '44px',
          height: '44px',
          borderRadius: '50%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 0,
          color: colors.text,
          flexShrink: 0,
        }}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M15 6L9 12L15 18"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      <h1
        style={{
          margin: 0,
          flex: 1,
          fontSize: '17px',
          lineHeight: '22px',
          fontWeight: 600,
          color: colors.text,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {title}
      </h1>
      {trailing && (
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
          {trailing}
        </div>
      )}
    </header>
  );
}

/**
 * 1:1 port of SlmSwitch.kt (46x27 track, 21px thumb, 3px inset, 44px touch height).
 */
export function SlmSwitch({
  checked,
  onChange,
  label,
  colors,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  colors: SlmColors;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className="slm-pressable"
      style={{
        minWidth: '46px',
        minHeight: '44px',
        background: 'transparent',
        border: 'none',
        padding: 0,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'flex-end',
      }}
    >
      <span
        style={{
          position: 'relative',
          width: '46px',
          height: '27px',
          borderRadius: '999px',
          backgroundColor: checked ? colors.accent : colors.surface3,
          transition: 'background-color 240ms cubic-bezier(0.4, 0, 0.2, 1)',
          display: 'inline-block',
        }}
      >
        <span
          style={{
            position: 'absolute',
            top: '3px',
            left: '3px',
            width: '21px',
            height: '21px',
            borderRadius: '50%',
            backgroundColor: '#FFFFFF',
            boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
            transform: checked ? 'translateX(19px)' : 'translateX(0)',
            transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        />
      </span>
    </button>
  );
}

/**
 * 1:1 port of SlmSegmented.kt (concentric 10px track -> 3px pad -> 7px thumb).
 */
export function SlmSegmented({
  options,
  selectedIndex,
  onSelect,
  colors,
}: {
  options: readonly string[];
  selectedIndex: number;
  onSelect: (index: number) => void;
  colors: SlmColors;
}) {
  const safeIndex = Math.max(0, Math.min(options.length - 1, selectedIndex));
  const widthPct = 100 / Math.max(1, options.length);

  return (
    <div
      role="tablist"
      style={{
        position: 'relative',
        display: 'grid',
        gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`,
        padding: '3px',
        borderRadius: '10px',
        backgroundColor: colors.surface2,
        width: '100%',
      }}
    >
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          top: '3px',
          bottom: '3px',
          left: '3px',
          width: `calc(${widthPct}% - ${(6 / options.length).toFixed(2)}px)`,
          borderRadius: '7px',
          backgroundColor: colors.surface,
          boxShadow: '0 1px 3px rgba(0, 0, 0, 0.12)',
          transform: `translateX(${safeIndex * 100}%)`,
          transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
          pointerEvents: 'none',
        }}
      />
      {options.map((label, idx) => {
        const selected = idx === safeIndex;
        return (
          <button
            key={label}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onSelect(idx)}
            style={{
              position: 'relative',
              zIndex: 1,
              border: 'none',
              background: 'transparent',
              padding: '7px 4px',
              fontSize: '13px',
              lineHeight: '18px',
              fontWeight: selected ? 600 : 500,
              color: selected ? colors.text : colors.muted,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              cursor: 'pointer',
              transition: 'color 180ms ease',
            }}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

export function SlmToast({
  message,
  colors,
}: {
  message: string | null;
  colors: SlmColors;
}) {
  if (!message) return null;
  return (
    <div
      style={{
        position: 'fixed',
        top: 'calc(env(safe-area-inset-top, 0px) + 14px)',
        left: 0,
        right: 0,
        display: 'flex',
        justifyContent: 'center',
        zIndex: 60,
        pointerEvents: 'none',
      }}
    >
      <div
        role="status"
        aria-live="polite"
        className="slm-floating-card-strong slm-capsule-enter"
        style={{
          borderRadius: '999px',
          padding: '8px 16px',
          fontSize: '13px',
          lineHeight: '18px',
          fontWeight: 500,
          color: colors.text,
          whiteSpace: 'nowrap',
        }}
      >
        {message}
      </div>
    </div>
  );
}

/**
 * 1:1 port of Android SlmDialog.kt:
 * 24px concentric card, strong hairline border, 40% scrim, snappy scale entry.
 */
export function SlmDialog({
  title,
  onDismiss,
  confirmLabel,
  onConfirm,
  dismissLabel = '取消',
  confirmEnabled = true,
  confirmDestructive = false,
  hideConfirm = false,
  colors,
  children,
}: {
  title: string;
  onDismiss: () => void;
  confirmLabel: string;
  onConfirm: () => void;
  dismissLabel?: string;
  confirmEnabled?: boolean;
  confirmDestructive?: boolean;
  hideConfirm?: boolean;
  colors: SlmColors;
  children?: React.ReactNode;
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onDismiss}
      className="slm-dialog-scrim"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 70,
        backgroundColor: 'rgba(0, 0, 0, 0.40)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="slm-floating-card-strong slm-capsule-enter"
        style={{
          width: '100%',
          maxWidth: '320px',
          borderRadius: '24px',
          padding: '16px',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px',
        }}
      >
        <div
          style={{
            fontSize: '17px',
            lineHeight: '22px',
            fontWeight: 600,
            color: colors.text,
          }}
        >
          {title}
        </div>
        {children}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: hideConfirm ? '1fr' : '1fr 1fr',
            gap: '8px',
            marginTop: '2px',
          }}
        >
          <button
            type="button"
            onClick={onDismiss}
            className="slm-pressable"
            style={{
              border: 'none',
              background: 'transparent',
              padding: '10px 8px',
              fontSize: '15px',
              fontWeight: 500,
              color: colors.muted,
            }}
          >
            {dismissLabel}
          </button>
          {!hideConfirm && (
            <button
              type="button"
              disabled={!confirmEnabled}
              onClick={onConfirm}
              className={confirmEnabled ? 'slm-pressable' : undefined}
              style={{
                border: 'none',
                background: 'transparent',
                padding: '10px 8px',
                fontSize: '15px',
                fontWeight: 600,
                color: !confirmEnabled
                  ? colors.dim
                  : confirmDestructive
                    ? colors.red
                    : colors.accent,
                cursor: confirmEnabled ? 'pointer' : 'default',
              }}
            >
              {confirmLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
