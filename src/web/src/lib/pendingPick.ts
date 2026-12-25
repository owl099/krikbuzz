import type { Bucket } from '../../../shared/predictions.js';

export interface PendingPick {
  matchId: string;
  round: number;
  innings: number;
  over: number;
  bucket: Bucket;
}

const KEY = 'krikbuzz:pendingPick';

export function savePendingPick(pick: PendingPick): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(pick));
  } catch {
    // Nothing we can do without storage -- the fan will just need to re-pick after login.
  }
}

export function readPendingPick(): PendingPick | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as PendingPick) : null;
  } catch {
    return null;
  }
}

export function clearPendingPick(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Already unreadable/unwritable -- nothing to clear.
  }
}
