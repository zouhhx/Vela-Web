import type { Lane, LaneDirection } from '../../domain/models';
import type { SlmColors } from '../theme/tokens';

export const LANE_STROKE_RATIO = 0.105;
export const FORK_BOTH_ASPECT_RATIO = 1.28;

export interface LaneGuideProps {
  lanes: Lane[];
  cardWidth: number;
  cardHeight: number;
  arrowRatio?: number;
  compact?: boolean;
  colors: SlmColors;
}

const SPECIAL_LABELS: Partial<Record<LaneDirection, string>> = {
  BUS: '公交',
  VARIABLE: '可变',
  HOV: 'HOV',
  TIDAL: '潮汐',
};

export function isForkBothLane(directions: readonly LaneDirection[]): boolean {
  const hasStraight = directions.includes('STRAIGHT');
  const hasLeft = directions.includes('LEFT') || directions.includes('SLIGHT_LEFT');
  const hasRight = directions.includes('RIGHT') || directions.includes('SLIGHT_RIGHT');
  return hasStraight && hasLeft && hasRight && !directions.includes('UTURN');
}

export function resolveLaneCardMinWidth(
  directions: readonly LaneDirection[],
  baseCardWidth: number,
  cardHeight: number,
  arrowRatio: number,
): number {
  if (!isForkBothLane(directions)) return baseCardWidth;
  const iconHeight = cardHeight * arrowRatio;
  const iconWidth = iconHeight * FORK_BOTH_ASPECT_RATIO;
  return Math.max(baseCardWidth, Math.ceil(iconWidth + 14));
}

function laneAriaLabel(directions: readonly LaneDirection[]): string {
  const names: Record<LaneDirection, string> = {
    EMPTY: '',
    STRAIGHT: '直行',
    LEFT: '左转',
    RIGHT: '右转',
    UTURN: '掉头',
    SLIGHT_LEFT: '左前方',
    SLIGHT_RIGHT: '右前方',
    BUS: '公交车道',
    VARIABLE: '可变车道',
    HOV: '多乘员车道',
    TIDAL: '潮汐车道',
  };
  return directions
    .map((d) => names[d])
    .filter(Boolean)
    .join('或');
}

function LaneGlyph({
  directions,
  color,
  height,
}: {
  directions: readonly LaneDirection[];
  color: string;
  height: number;
}) {
  const stroke = 24 * LANE_STROKE_RATIO; // 2.52 in 24-unit vertical viewBox -> exact h * 0.105 physical width
  const special = directions.find((d) => SPECIAL_LABELS[d] !== undefined);
  const arrows = directions.filter((d) => SPECIAL_LABELS[d] === undefined && d !== 'EMPTY');

  if (arrows.length === 0 && special) {
    const label = SPECIAL_LABELS[special] ?? '';
    return (
      <span
        style={{
          fontSize: `${Math.max(11, Math.round(height * 0.42))}px`,
          lineHeight: 1,
          fontWeight: 700,
          color,
          letterSpacing: label === 'HOV' ? '-0.02em' : '0',
          whiteSpace: 'nowrap',
        }}
      >
        {label}
      </span>
    );
  }

  const hasStraight = arrows.includes('STRAIGHT');
  const hasLeft = arrows.includes('LEFT');
  const hasRight = arrows.includes('RIGHT');
  const hasSlightLeft = arrows.includes('SLIGHT_LEFT');
  const hasSlightRight = arrows.includes('SLIGHT_RIGHT');
  const hasUturn = arrows.includes('UTURN');
  const forkBoth = isForkBothLane(arrows);

  // CE-004: 3-way FORK_BOTH uses a 1.28:1 wide canvas (30.72 x 24) with elevated straight arrow
  // and left/right 90-deg rounded branches lowered to armY = 0.57 * 24 = 13.68.
  if (forkBoth) {
    const width = Math.round(height * FORK_BOTH_ASPECT_RATIO * 10) / 10;
    return (
      <svg
        width={width}
        height={height}
        viewBox="0 0 30.72 24"
        fill="none"
        aria-hidden="true"
        data-lane-glyph="fork-both"
        style={{ display: 'block', flexShrink: 0 }}
      >
        <path
          d="M 15.36 20.8 L 15.36 3.2"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
        />
        <path
          d="M 11.76 7.0 L 15.36 3.2 L 18.96 7.0"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M 15.36 16.8 Q 15.36 13.68 12.24 13.68 L 3.4 13.68"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M 6.9 10.2 L 3.4 13.68 L 6.9 17.16"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M 15.36 16.8 Q 15.36 13.68 18.48 13.68 L 27.32 13.68"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M 23.82 10.2 L 27.32 13.68 L 23.82 17.16"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  return (
    <svg
      width={height}
      height={height}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      style={{ display: 'block', flexShrink: 0 }}
    >
      {/* Single STRAIGHT */}
      {hasStraight && !hasLeft && !hasRight && !hasSlightLeft && !hasSlightRight && !hasUturn && (
        <>
          <path d="M 12 20.6 L 12 3.8" stroke={color} strokeWidth={stroke} strokeLinecap="round" />
          <path
            d="M 7.4 8.6 L 12 3.8 L 16.6 8.6"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}

      {/* Single LEFT */}
      {!hasStraight && hasLeft && !hasRight && !hasUturn && (
        <>
          <path
            d="M 16.6 20.6 L 16.6 11.4 Q 16.6 8.4 13.6 8.4 L 4.0 8.4"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 8.4 4.2 L 4.0 8.4 L 8.4 12.6"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}

      {/* Single RIGHT */}
      {!hasStraight && !hasLeft && hasRight && !hasUturn && (
        <>
          <path
            d="M 7.4 20.6 L 7.4 11.4 Q 7.4 8.4 10.4 8.4 L 20.0 8.4"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 15.6 4.2 L 20.0 8.4 L 15.6 12.6"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}

      {/* Single UTURN */}
      {!hasStraight && !hasLeft && !hasRight && hasUturn && (
        <>
          <path
            d="M 16.6 20.6 L 16.6 8.6 A 4.6 4.6 0 0 0 7.4 8.6 L 7.4 16.4"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 3.6 12.4 L 7.4 16.4 L 11.2 12.4"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}

      {/* Single SLIGHT_LEFT */}
      {!hasStraight && !hasLeft && !hasRight && !hasUturn && hasSlightLeft && (
        <>
          <path
            d="M 15.4 20.6 L 15.4 13.4 Q 15.4 11.2 13.8 9.7 L 6.8 4.4"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 6.8 10.0 L 6.8 4.4 L 12.4 4.8"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}

      {/* Single SLIGHT_RIGHT */}
      {!hasStraight && !hasLeft && !hasRight && !hasUturn && !hasSlightLeft && hasSlightRight && (
        <>
          <path
            d="M 8.6 20.6 L 8.6 13.4 Q 8.6 11.2 10.2 9.7 L 17.2 4.4"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 17.2 10.0 L 17.2 4.4 L 11.6 4.8"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}

      {/* STRAIGHT + LEFT (1+4) */}
      {hasStraight && (hasLeft || hasSlightLeft) && !hasRight && !hasSlightRight && !hasUturn && (
        <>
          <path
            d="M 15.4 20.6 L 15.4 3.8"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
          />
          <path
            d="M 11.6 7.8 L 15.4 3.8 L 19.2 7.8"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 15.4 15.6 Q 15.4 12.4 12.2 12.4 L 4.0 12.4"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 7.8 8.7 L 4.0 12.4 L 7.8 16.1"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}

      {/* STRAIGHT + RIGHT (1+2) */}
      {hasStraight && !hasLeft && !hasSlightLeft && (hasRight || hasSlightRight) && !hasUturn && (
        <>
          <path
            d="M 8.6 20.6 L 8.6 3.8"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
          />
          <path
            d="M 4.8 7.8 L 8.6 3.8 L 12.4 7.8"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 8.6 15.6 Q 8.6 12.4 11.8 12.4 L 20.0 12.4"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 16.2 8.7 L 20.0 12.4 L 16.2 16.1"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}

      {/* LEFT + RIGHT (2+4) */}
      {!hasStraight && (hasLeft || hasSlightLeft) && (hasRight || hasSlightRight) && !hasUturn && (
        <>
          <path
            d="M 12 20.6 L 12 13.4"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
          />
          <path
            d="M 12 13.8 Q 12 10.2 8.6 10.2 L 3.8 10.2"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 7.4 6.7 L 3.8 10.2 L 7.4 13.7"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 12 13.8 Q 12 10.2 15.4 10.2 L 20.2 10.2"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 16.6 6.7 L 20.2 10.2 L 16.6 13.7"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}

      {/* UTURN + STRAIGHT (1+3) or UTURN + STRAIGHT + LEFT (1+3+4) */}
      {hasUturn && hasStraight && (
        <>
          <path
            d="M 16.8 20.6 L 16.8 3.8"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
          />
          <path
            d="M 13.2 7.6 L 16.8 3.8 L 20.4 7.6"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 16.8 14.2 A 4.1 4.1 0 0 0 8.6 14.2 L 8.6 18.8"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 5.4 15.6 L 8.6 18.8 L 11.8 15.6"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {(hasLeft || hasSlightLeft) && (
            <>
              <path
                d="M 16.8 9.2 L 4.4 9.2"
                stroke={color}
                strokeWidth={stroke}
                strokeLinecap="round"
              />
              <path
                d="M 7.6 6.1 L 4.4 9.2 L 7.6 12.3"
                stroke={color}
                strokeWidth={stroke}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          )}
        </>
      )}

      {/* UTURN + LEFT (3+4) */}
      {hasUturn && !hasStraight && (hasLeft || hasSlightLeft) && !hasRight && (
        <>
          <path
            d="M 17.4 20.6 L 17.4 10.8 Q 17.4 7.8 14.4 7.8 L 4.0 7.8"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 7.6 4.4 L 4.0 7.8 L 7.6 11.2"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 17.4 15.2 A 3.6 3.6 0 0 0 10.2 15.2 L 10.2 19.2"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 7.3 16.4 L 10.2 19.2 L 13.1 16.4"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}

      {/* UTURN + RIGHT (2+3) */}
      {hasUturn && !hasStraight && !hasLeft && (hasRight || hasSlightRight) && (
        <>
          <path
            d="M 12.2 20.6 L 12.2 11.0 Q 12.2 8.0 15.2 8.0 L 20.2 8.0"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 16.6 4.6 L 20.2 8.0 L 16.6 11.4"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 12.2 14.6 A 3.6 3.6 0 0 0 5.0 14.6 L 5.0 19.2"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 2.3 16.4 L 5.0 19.2 L 7.7 16.4"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
    </svg>
  );
}

/**
 * Equal-weight cruise lane guidance cards aligned with Android v3.2.6 (CE-004 + CE-013):
 * White cards with crisp dark-ink vector arrows; ignores Baidu's speculative `highlight`
 * in cruise mode because there is no active navigation destination.
 */
export function LaneGuide({
  lanes,
  cardWidth,
  cardHeight,
  arrowRatio = 0.64,
  compact = false,
  colors,
}: LaneGuideProps) {
  if (lanes.length === 0) return null;

  const gap = compact ? 4 : 6;
  const radius = compact ? 10 : 12;
  const arrowHeight = Math.round(cardHeight * arrowRatio);

  return (
    <div
      className="slm-capsule-enter"
      role="group"
      aria-label="前方车道"
      style={{
        marginTop: `${compact ? 8 : 10}px`,
        maxWidth: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: `${gap}px`,
      }}
    >
      {lanes.map((lane, idx) => {
        const minW = resolveLaneCardMinWidth(lane.directions, cardWidth, cardHeight, arrowRatio);
        return (
          <div
            key={`${lane.directions.join('-')}-${idx}`}
            aria-label={laneAriaLabel(lane.directions)}
            style={{
              width: `${minW}px`,
              height: `${cardHeight}px`,
              minWidth: 0,
              flex: `0 1 ${minW}px`,
              borderRadius: `${radius}px`,
              backgroundColor: '#FFFFFF',
              border: '0.5px solid rgba(0, 0, 0, 0.12)',
              boxShadow: '0 2px 8px rgba(0, 0, 0, 0.14)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '0 4px',
            }}
          >
            <LaneGlyph directions={lane.directions} color={colors.signInk} height={arrowHeight} />
          </div>
        );
      })}
    </div>
  );
}
