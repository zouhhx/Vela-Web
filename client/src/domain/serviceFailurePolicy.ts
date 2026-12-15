export type ServiceFailureKind = 'NONE' | 'TRANSIENT' | 'AUTH' | 'QUOTA';

const QUOTA_WORDS = ['quota', '配额', '超限', '天配额', '并发'];

const AUTH_WORDS = [
  '权限',
  '未开通',
  '未授权',
  '无权限',
  '过期',
  '到期',
  '回收',
  '失效',
  '鉴权失败',
  'auth failed',
  'not authorized',
  'unauthorized',
  'forbidden',
  'permission denied',
  'invalid ak',
  'invalid key',
  'expired',
];

export const ServiceFailurePolicy = {
  AUTH_PAUSE_MS: 30 * 60_000,
  QUOTA_PAUSE_MS: 15 * 60_000,
  MAX_TRANSIENT_BACKOFF_MS: 30_000,

  classify(status: number | null | undefined, message: string | null | undefined): ServiceFailureKind {
    if (status === 0) return 'NONE';
    if (status === 302) return 'QUOTA';
    const text = (message ?? '').toLowerCase();
    // Check quota wording before status === 401: Baidu Web API uses status=401 for
    // transient concurrency/QPS quota limits, which must not lock out for 30 min as EXPIRED.
    if (QUOTA_WORDS.some((w) => text.includes(w))) return 'QUOTA';
    if (status === 401 || status === 403) return 'AUTH';
    if (AUTH_WORDS.some((w) => text.includes(w))) return 'AUTH';
    return status === null || status === undefined ? 'NONE' : 'TRANSIENT';
  },

  retryDelayMs(kind: ServiceFailureKind, attempt: number): number {
    switch (kind) {
      case 'AUTH':
        return ServiceFailurePolicy.AUTH_PAUSE_MS;
      case 'QUOTA':
        return ServiceFailurePolicy.QUOTA_PAUSE_MS;
      case 'TRANSIENT': {
        const exponent = Math.max(0, Math.min(4, Math.trunc(attempt)));
        return Math.min(2_000 << exponent, ServiceFailurePolicy.MAX_TRANSIENT_BACKOFF_MS);
      }
      case 'NONE':
        return 0;
    }
  },

  isServicePaused(kind: ServiceFailureKind): boolean {
    return kind === 'AUTH' || kind === 'QUOTA';
  },
} as const;
