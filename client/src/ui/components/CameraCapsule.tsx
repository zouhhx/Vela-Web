import type { CameraType } from '../../domain/models';
import type { SlmColors } from '../theme/tokens';
import { MiniLimitSign } from './LimitSign';

export interface CameraCapsuleProps {
  visible: boolean;
  cameraType: CameraType;
  distText: string;
  label: string;
  limit: number | null;
  compact?: boolean;
  spacious?: boolean;
  colors: SlmColors;
}

function CamIcon({ type, color, size }: { type: CameraType; color: string; size: number }) {
  const ariaLabel =
    type === 'INTERVAL' ? '区间测速' : type === 'MOBILE' ? '移动测速' : '电子眼';
  if (type === 'INTERVAL') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        role="img"
        aria-label={ariaLabel}
        style={{ flexShrink: 0 }}
      >
        <circle cx="12" cy="13" r="8" stroke={color} strokeWidth="1.8" />
        <path
          d="M12 9V13L14.6 14.6"
          stroke={color}
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <line x1="9.5" y1="3" x2="14.5" y2="3" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
        <line x1="12" y1="3" x2="12" y2="5.5" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      role="img"
      aria-label={ariaLabel}
      style={{ flexShrink: 0 }}
    >
      <rect
        x="3"
        y="7"
        width="13"
        height="10"
        rx="2"
        stroke={color}
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="M16 10L21 8V16L16 14Z"
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="9.5" cy="12" r="2.4" stroke={color} strokeWidth="1.8" />
    </svg>
  );
}

/**
 * 1:1 port of Android CameraCapsule.kt.
 */
export function CameraCapsule({
  visible,
  cameraType,
  distText,
  label,
  limit,
  compact = false,
  spacious = false,
  colors,
}: CameraCapsuleProps) {
  if (!visible) return null;

  const gap = compact ? 9 : spacious ? 13 : 12;
  const signSize = compact ? 32 : spacious ? 44 : 40;
  const iconSize = compact ? 18 : spacious ? 24 : 22;
  const fontSize = compact ? 12.5 : spacious ? 16 : 14;
  const padStart = compact ? 7 : spacious ? 11 : 10;
  const padEnd = compact ? 15 : spacious ? 22 : 20;
  const padV = compact ? 6 : spacious ? 10 : 9;
  const hasValidLimit = limit !== null && limit > 0;

  return (
    <div
      className="slm-capsule-enter"
      style={{
        marginTop: `${compact ? 10 : 12}px`,
        borderRadius: '999px',
        backgroundColor: colors.surface,
        border: `0.5px solid ${colors.hairlineStrong}`,
        padding: `${padV}px ${padEnd}px ${padV}px ${hasValidLimit ? padStart : padEnd - 4}px`,
        display: 'inline-flex',
        alignItems: 'center',
        gap: `${gap}px`,
        maxWidth: '100%',
      }}
    >
      {hasValidLimit && <MiniLimitSign limit={limit} size={signSize} colors={colors} />}
      <CamIcon type={cameraType} color={colors.red} size={iconSize} />
      <span
        className="slm-tabular"
        style={{
          fontSize: `${fontSize}px`,
          lineHeight: 1.2,
          whiteSpace: 'nowrap',
        }}
      >
        <strong style={{ color: colors.text, fontWeight: 700 }}>{distText}</strong>
        <span style={{ color: colors.muted, fontWeight: 400 }}>{` 后 · ${label}`}</span>
      </span>
    </div>
  );
}
