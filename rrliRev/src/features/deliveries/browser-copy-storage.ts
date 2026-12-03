import { isSupabaseConfigured } from "../../lib/config/env.ts";

/**
 * Storage for the browser's own copies of deliveries, trucks and company finance entries.
 *
 * In preview mode (no Supabase) these copies are the only place records live, so they are
 * kept in localStorage. With Supabase connected the server is the source of truth: the
 * copies are kept in this tab's memory only, so an edit still shows at once on other
 * screens of the same tab, but nothing outlives a reload. Copies left in localStorage by
 * older versions are erased on first use; otherwise records deleted on the server would
 * keep coming back in this browser.
 */
const memoryCopies = new Map<string, string>();
const discardedKeys = new Set<string>();

function serverOwnsData(): boolean {
  return isSupabaseConfigured();
}

function discardSavedCopy(key: string): void {
  if (discardedKeys.has(key)) return;
  discardedKeys.add(key);
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Storage unavailable: nothing to discard.
  }
}

export function isBrowserCopyMemoryOnly(): boolean {
  return serverOwnsData();
}

export const browserCopyStorage = {
  getItem(key: string): string | null {
    if (serverOwnsData()) {
      discardSavedCopy(key);
      return memoryCopies.get(key) ?? null;
    }
    return window.localStorage.getItem(key);
  },
  setItem(key: string, value: string): void {
    if (serverOwnsData()) {
      discardSavedCopy(key);
      memoryCopies.set(key, value);
      return;
    }
    window.localStorage.setItem(key, value);
  },
  removeItem(key: string): void {
    memoryCopies.delete(key);
    window.localStorage.removeItem(key);
  },
};
