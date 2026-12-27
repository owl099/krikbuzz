import type { AlertChoices, SavedAlerts } from '../../../shared/alerts.js';
import { apiFetch } from './api.js';

/** Why alerts can't be turned on here, or null if they can. */
export type AlertsProblem = 'add-to-home-screen' | 'unsupported' | 'blocked' | null;

function isIPhoneOrIPad(): boolean {
  // An iPad says it's a Mac, but no Mac has a touch screen.
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
function isInstalled(): boolean {
  return (navigator as { standalone?: boolean }).standalone === true || window.matchMedia('(display-mode: standalone)').matches;
}

export function alertsProblem(): AlertsProblem {
  if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) {
    // On iPhone these only exist in an app opened from the Home Screen.
    return isIPhoneOrIPad() && !isInstalled() ? 'add-to-home-screen' : 'unsupported';
  }
  return Notification.permission === 'denied' ? 'blocked' : null;
}

const url = (matchId: string) => `/api/matches/${encodeURIComponent(matchId)}/alerts`;

export async function getPublicKey(): Promise<string | null> {
  return (await apiFetch<{ publicKey: string | null }>('/api/push/key')).publicKey;
}

async function existingSubscription(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration('/');
  return (await registration?.pushManager?.getSubscription()) ?? null;
}

/** What this browser is signed up for, without asking the fan for anything. */
export async function getSavedAlerts(matchId: string, token: string): Promise<SavedAlerts | null> {
  if (alertsProblem() !== null) return null;
  const subscription = await existingSubscription();
  if (!subscription) return null;
  return (await apiFetch<{ alerts: SavedAlerts | null }>(`${url(matchId)}/status`, { method: 'POST', token, body: { endpoint: subscription.endpoint } })).alerts;
}

/**
 * The fan has already said yes to the browser's question. `stillWanted` is
 * asked just before saving, so a slow try can't undo the one made after it.
 */
export async function turnOnAlerts(matchId: string, token: string, publicKey: string, choices: AlertChoices, stillWanted: () => boolean): Promise<SavedAlerts> {
  await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
  const { pushManager } = await navigator.serviceWorker.ready;
  let subscription = await pushManager.getSubscription();
  if (subscription && toBase64Url(subscription.options.applicationServerKey) !== publicKey) {
    // Made with keys the server no longer has.
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
  if (!stillWanted()) throw new Error('replaced by a newer try');
  return apiFetch<SavedAlerts>(url(matchId), { method: 'PUT', token, body: { subscription: subscription.toJSON(), ...choices } });
}

/** Undoing the browser's own sign-up means nothing can arrive, even if the server can't be reached. */
export async function turnOffAlerts(matchId: string, token: string): Promise<void> {
  const subscription = await existingSubscription();
  if (!subscription) return;
  const { endpoint } = subscription;
  const [here, onServer] = await Promise.allSettled([subscription.unsubscribe(), apiFetch(url(matchId), { method: 'DELETE', token, body: { endpoint } })]);
  if (here.status === 'rejected' && onServer.status === 'rejected') throw onServer.reason;
}

function toBase64Url(key: ArrayBuffer | null): string {
  if (!key) return '';
  return btoa(String.fromCharCode(...new Uint8Array(key))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
