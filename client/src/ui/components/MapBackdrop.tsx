import { hexWithAlpha, type SlmColors } from '../theme/tokens';

export interface MapBackdropProps {
  colors: SlmColors;
  landscape?: boolean;
}

/**
 * 1:1 port of Android MapBackdrop.kt:
 * Stylized geometric vector map fallback (no fabricated speed limits or cameras).
 */
export function MapBackdrop({ colors, landscape = false }: MapBackdropProps) {
  const viewBox = landscape ? '0 0 460 540' : '0 0 400 800';
  const offsetX = landscape ? -20 : 0;
  const offsetY = landscape ? -220 : 0;

  return (
    <div
      aria-hidden="true"
      style={{
        position: 'absolute',
        inset: 0,
        backgroundColor: colors.mapBg,
        overflow: 'hidden',
      }}
    >
      <svg
        width="100%"
        height="100%"
        viewBox={viewBox}
        preserveAspectRatio="xMidYMid slice"
        style={{ display: 'block', width: '100%', height: '100%' }}
      >
        <g transform={`translate(${offsetX}, ${offsetY})`}>
          <rect x="-100" y="-100" width="660" height="1000" fill={colors.mapBg} />
          <path
            d="M -20 120 Q 140 80 240 150 Q 340 220 420 120"
            fill="none"
            stroke={hexWithAlpha(colors.mapPark, 0.65)}
            strokeWidth="54"
            strokeLinecap="round"
          />
          <polyline
            points="300,-20 285,200 330,420 300,820"
            fill="none"
            stroke={colors.mapRoad}
            strokeWidth="24"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <polyline
            points="-20,300 180,320 320,280 420,320"
            fill="none"
            stroke={colors.mapRoad}
            strokeWidth="16"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <polyline
            points="80,-20 120,260 90,500 160,820"
            fill="none"
            stroke={colors.mapRoad2}
            strokeWidth="13"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <polyline
            points="-20,580 160,560 300,600 420,560"
            fill="none"
            stroke={colors.mapRoad2}
            strokeWidth="12"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <polyline
            points="305,820 305,440 290,280 285,200 300,60"
            fill="none"
            stroke={hexWithAlpha(colors.accent, 0.14)}
            strokeWidth="16"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <polyline
            points="305,820 305,440 290,280 285,200 300,60"
            fill="none"
            stroke={hexWithAlpha(colors.accent, 0.95)}
            strokeWidth="7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="305" cy="620" r="26" fill={hexWithAlpha(colors.accent, 0.18)} />
          <circle cx="305" cy="620" r="11" fill={colors.accent} stroke={colors.mapBg} strokeWidth="3" />
        </g>
      </svg>
    </div>
  );
}
