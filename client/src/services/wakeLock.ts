/**
 * Screen Wake Lock controller for iOS 16.4+ Safari / PWA.
 * Silently degrades on unsupported browsers and automatically re-acquires when returning to foreground.
 */
export class WakeLockController {
  private sentinel: WakeLockSentinel | null = null;
  private enabled = false;
  private started = false;

  private readonly onVisibilityChange = () => {
    if (document.visibilityState === 'visible' && this.enabled) {
      void this.acquire();
    } else if (document.visibilityState === 'hidden') {
      void this.releaseSentinel();
    }
  };

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (enabled) {
      this.attachVisibilityListener();
      if (document.visibilityState === 'visible') {
        void this.acquire();
      }
    } else {
      void this.releaseSentinel();
    }
  }

  dispose(): void {
    this.enabled = false;
    if (this.started) {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
      this.started = false;
    }
    void this.releaseSentinel();
  }

  private attachVisibilityListener(): void {
    if (this.started || typeof document === 'undefined') return;
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.started = true;
  }

  private async acquire(): Promise<void> {
    if (!this.enabled) return;
    if (this.sentinel && !this.sentinel.released) return;
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator) || !navigator.wakeLock) {
      return;
    }
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      if (!this.enabled) {
        await sentinel.release();
        return;
      }
      this.sentinel = sentinel;
      sentinel.addEventListener('release', () => {
        if (this.sentinel === sentinel) {
          this.sentinel = null;
        }
      });
    } catch {
      // iOS Safari may reject before user gesture or in low-power mode; stay silent
    }
  }

  private async releaseSentinel(): Promise<void> {
    const current = this.sentinel;
    this.sentinel = null;
    if (!current || current.released) return;
    try {
      await current.release();
    } catch {
      // Ignore release errors
    }
  }
}
