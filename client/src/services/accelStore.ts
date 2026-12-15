import type { TestModeId, TestRecord } from '../domain/accel/models';

const STORAGE_KEY = 'velora_web_accel_records_v1';
const MAX_RECORDS = 100;

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Local persistence for 0-100 acceleration records (newest first).
 */
export class AccelHistoryStore {
  constructor(private readonly storage: StorageLike | null = defaultStorage()) {}

  loadAll(): TestRecord[] {
    if (!this.storage) return [];
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed as TestRecord[];
    } catch {
      return [];
    }
  }

  save(record: TestRecord): TestRecord {
    const existing = this.loadAll();
    const maxId = existing.reduce((acc, r) => Math.max(acc, r.id || 0), 0);
    const saved: TestRecord = {
      ...record,
      id: record.id > 0 ? record.id : maxId + 1,
    };
    const next = [saved, ...existing.filter((r) => r.id !== saved.id)].slice(0, MAX_RECORDS);
    this.writeAll(next);
    return saved;
  }

  delete(id: number): void {
    const next = this.loadAll().filter((r) => r.id !== id);
    this.writeAll(next);
  }

  deleteAll(): void {
    this.writeAll([]);
  }

  bestValid(mode: TestModeId = 'ZERO_100'): TestRecord | null {
    const valid = this.loadAll().filter(
      (r) => r.valid && r.durationMs > 0 && (!r.mode || r.mode === mode),
    );
    if (valid.length === 0) return null;
    valid.sort((a, b) => {
      if (a.durationMs !== b.durationMs) return a.durationMs - b.durationMs;
      return b.startedAtMs - a.startedAtMs;
    });
    return valid[0];
  }

  private writeAll(records: TestRecord[]): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(records));
    } catch {
      // Ignore storage quota errors
    }
  }
}
