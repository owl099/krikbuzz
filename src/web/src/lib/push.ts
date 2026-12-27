import type { AlertChoices, SavedAlerts } from '../../../shared/alerts.js';
import { apiFetch, ApiError } from './api.js';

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

/** Background script, the browser's push sign-up, saving on our server. */
export type AlertStep = 'SW' | 'PUSH' | 'SAVE';

const STEP_FAILED: Record<AlertStep, string> = {
  SW: 'Couldn’t start the background script that shows alerts. Reload the page and try again.',
  PUSH: 'Your browser couldn’t sign up with its alert service, even on a second try.',
  SAVE: 'Your browser is ready, but we couldn’t save your alerts on our server. Check your connection and try again.',
};

/** Shown to the fan. Never holds the browser's own message, which can include the push address. */
export class AlertError extends Error {
  step: AlertStep;
  code: string;

  constructor(step: AlertStep, cause: unknown) {
    const answered = cause instanceof ApiError ? cause : null;
    super(answered?.status === 401 ? 'Your login has ended. Log in again to change alerts.' : answered && answered.status < 500 ? answered.message : STEP_FAILED[step]);
    this.step = step;
    // An error's name is a fixed word, such as AbortError.
    const name = answered ? String(answered.status) : cause instanceof Error || cause instanceof DOMException ? cause.name : '';
    this.code = `${step}-${/^\w{1,30}$/.test(name) ? name : 'Unknown'}`;
  }
}

async function during<T>(step: AlertStep, onStep: (step: AlertStep) => void, work: () => Promise<T>): Promise<T> {
  onStep(step);
  try {
    return await work();
  } catch (err) {
    throw new AlertError(step, err);
  }
}

/**
 * The fan has already said yes to the browser's question. `stillWanted` is
 * asked just before saving, so a slow try can't undo the one made after it.
 */
export async function turnOnAlerts(matchId: string, token: string, publicKey: string, choices: AlertChoices, stillWanted: () => boolean, onStep: (step: AlertStep) => void): Promise<SavedAlerts> {
  const pushManager = await during('SW', onStep, async () => {
    await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
    return (await navigator.serviceWorker.ready).pushManager;
  });
  const signUp = () => during('PUSH', onStep, () => subscribe(pushManager, publicKey));
  const subscription = await signUp().catch(async (err) => {
    // A newer try may already have a good sign-up: leave that alone.
    if (!stillWanted()) throw err;
    await removeSignUp(pushManager);
    return signUp();
  });
  if (!stillWanted()) throw new Error('replaced by a newer try');
  return during('SAVE', onStep, () => apiFetch<SavedAlerts>(url(matchId), { method: 'PUT', token, body: { subscription: subscription.toJSON(), ...choices } }));
}

async function subscribe(pushManager: PushManager, publicKey: string): Promise<PushSubscription> {
  const old = await pushManager.getSubscription();
  if (old && toBase64Url(old.options.applicationServerKey) === publicKey) return old;
  // Made with keys the server no longer has.
  await old?.unsubscribe();
  return pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
}

/** Whatever is left of an earlier sign-up can be what stops a new one. */
async function removeSignUp(pushManager: PushManager): Promise<void> {
  try {
    await (await pushManager.getSubscription())?.unsubscribe();
  } catch {
    // The second try will say what's wrong.
  }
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
