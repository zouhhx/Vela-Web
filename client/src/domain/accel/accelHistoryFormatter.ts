import {
  type TestModeId,
  type TestQuality,
  type TestRecord,
  segmentLabel,
} from './models';
import { PerformanceCalculator } from './performanceCalculator';

export interface AccelHistoryItem {
  id: number;
  durationText: string;
  startedAtMs: number;
  valid: boolean;
  qualityText: string;
  gpsRateText: string;
  reason: string | null;
  totalGText: string;
  assistEnabled: boolean;
  assistValidated: boolean;
  isBest: boolean;
}

export interface AccelSegmentItem {
  rangeLabel: string;
  durationText: string;
  avgGText: string;
  valid: boolean;
}

export interface AccelHistoryDetail {
  id: number;
  zeroTo60Text: string;
  totalGText: string;
  assistText: string;
  segments: AccelSegmentItem[];
}

/**
 * 1:1 port of Android AccelHistoryFormatter (AccelViewModel.kt).
 */
export const AccelHistoryFormatter = {
  formatDuration(ms: number, rateHz: number): string {
    if (ms <= 0) return '—';
    const seconds = ms / 1000.0;
    return rateHz >= 5.0 ? seconds.toFixed(2) : seconds.toFixed(1);
  },

  formatDurationWithUnit(ms: number, rateHz: number): string {
    const core = AccelHistoryFormatter.formatDuration(ms, rateHz);
    return core === '—' ? core : `${core} s`;
  },

  qualityLabel(quality: TestQuality | null | undefined): string {
    switch (quality) {
      case 'GOOD':
        return '正常';
      case 'FAIR':
        return '一般';
      case 'POOR':
        return '低置信';
      case 'INTERRUPTED':
        return '信号中断';
      case 'ABORTED':
        return '已取消';
      default:
        return '数据不足';
    }
  },

  shortInvalidBadge(rawReason: string | null | undefined): string {
    const text = (rawReason ?? '').trim();
    if (!text) return '无效';
    if (text.includes('中断') || (text.includes('超时') && text.includes('确认'))) {
      return '信号中断';
    }
    if (text.includes('定位')) return '定位异常';
    if (text.includes('减速')) return '中途减速';
    if (text.includes('超时')) return '已超时';
    if (text.includes('跳变') || text.includes('回落')) return '数据异常';
    if (text.includes('取消') || text.includes('后台')) return '已取消';
    return '无效';
  },

  formatGpsRate(rateHz: number): string {
    if (!Number.isFinite(rateHz) || rateHz <= 0.0) return '';
    return rateHz >= 1.5 ? `${rateHz.toFixed(0)} Hz` : `${rateHz.toFixed(1)} Hz`;
  },

  formatG(g: number): string {
    return Number.isFinite(g) && g > 0.0 ? `${g.toFixed(2)} G` : '—';
  },

  buildHistoryItems(
    records: TestRecord[],
    mode: TestModeId = 'ZERO_100',
  ): AccelHistoryItem[] {
    const filtered = records.filter((r) => !r.mode || r.mode === mode);
    const validCandidates = filtered.filter((r) => r.valid && r.durationMs > 0);
    let bestId: number | null = null;
    if (validCandidates.length > 0) {
      const sorted = [...validCandidates].sort((a, b) => {
        if (a.durationMs !== b.durationMs) return a.durationMs - b.durationMs;
        return b.startedAtMs - a.startedAtMs;
      });
      bestId = sorted[0].id;
    }

    return filtered.map((record) => {
      const timestamp = record.startedAtMs > 0 ? record.startedAtMs : record.createdAtMs;
      return {
        id: record.id,
        durationText:
          record.valid && record.durationMs > 0
            ? AccelHistoryFormatter.formatDurationWithUnit(record.durationMs, record.gpsRateHz)
            : '—',
        startedAtMs: timestamp,
        valid: record.valid && record.durationMs > 0,
        qualityText: AccelHistoryFormatter.qualityLabel(record.quality),
        gpsRateText: AccelHistoryFormatter.formatGpsRate(record.gpsRateHz),
        reason: !record.valid && record.reason.trim() ? record.reason : null,
        totalGText: AccelHistoryFormatter.formatG(record.totalG),
        assistEnabled: record.assistEnabled,
        assistValidated: record.assistValidated,
        isBest: bestId !== null && record.id === bestId,
      };
    });
  },

  buildDetail(record: TestRecord): AccelHistoryDetail {
    const rate = record.gpsRateHz;
    const crossing60 = PerformanceCalculator.crossing(record.samples, 60.0)?.tMs ?? null;
    let zeroTo60Text = '—';
    if (record.valid && crossing60 !== null) {
      zeroTo60Text = AccelHistoryFormatter.formatDurationWithUnit(Math.round(crossing60), rate);
    } else if (record.valid) {
      const segs60 = record.segments.filter((s) => s.upperKmh <= 60.0 + 1e-6);
      const allValid =
        segs60.length === 6 && segs60.every((s) => s.durationMs !== null && s.durationMs > 0);
      if (allValid) {
        const sumMs = segs60.reduce((acc, s) => acc + (s.durationMs ?? 0), 0);
        zeroTo60Text = AccelHistoryFormatter.formatDurationWithUnit(sumMs, rate);
      }
    }

    const assistText = !record.assistEnabled
      ? '未启用'
      : record.assistValidated
        ? '已辅助'
        : '未触发';

    const segments: AccelSegmentItem[] = record.segments.map((seg) => {
      const validSeg =
        seg.durationMs !== null &&
        seg.durationMs > 0 &&
        (seg.status === 'OK' || seg.status === 'LOW');
      return {
        rangeLabel: segmentLabel(seg),
        durationText:
          seg.durationMs !== null && seg.durationMs > 0
            ? `${(seg.durationMs / 1000.0).toFixed(2)} s`
            : '—',
        avgGText:
          seg.avgG !== null && Number.isFinite(seg.avgG) && seg.avgG > 0.0
            ? `${seg.avgG.toFixed(2)} G`
            : '—',
        valid: validSeg,
      };
    });

    return {
      id: record.id,
      zeroTo60Text,
      totalGText: AccelHistoryFormatter.formatG(record.totalG),
      assistText,
      segments,
    };
  },
} as const;
