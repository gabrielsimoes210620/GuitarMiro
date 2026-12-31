/**
 * Lightweight localStorage cache for Gemini chart plans so repeated generation
 * on the same song/video never consumes extra API quota.
 */
const CACHE_PREFIX = 'riffforge:aiplan:v1:';
const MAX_ENTRIES = 60;

export function getCachedAiPlan<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(`${CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt: number; data: T };
    return parsed?.data ?? null;
  } catch {
    return null;
  }
}

export function setCachedAiPlan<T>(key: string, data: T): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) keys.push(k);
    }
    if (keys.length >= MAX_ENTRIES) {
      // Evict oldest few entries
      const items = keys
        .map((k) => {
          try {
            const p = JSON.parse(window.localStorage.getItem(k) || '{}') as { savedAt?: number };
            return { k, savedAt: p.savedAt || 0 };
          } catch {
            return { k, savedAt: 0 };
          }
        })
        .sort((a, b) => a.savedAt - b.savedAt);
      for (const old of items.slice(0, 10)) {
        window.localStorage.removeItem(old.k);
      }
    }
    window.localStorage.setItem(
      `${CACHE_PREFIX}${key}`,
      JSON.stringify({ savedAt: Date.now(), data }),
    );
  } catch {
    // Ignore storage quota errors
  }
}
