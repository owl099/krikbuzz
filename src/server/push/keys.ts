import { createECDH } from 'node:crypto';

export interface PushKeys {
  subject: string;
  publicKey: string;
  privateKey: string;
}

/** Push services want a way to reach whoever sends. A web address will do, so no email is needed. */
const DEFAULT_SUBJECT = 'https://github.com/owl099/krikbuzz';

/** Null without usable keys: alerts are then off and everything else works. Never logs a key. */
export function pushKeysFromEnv(env: NodeJS.ProcessEnv): PushKeys | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  const off = (why: string) => {
    // eslint-disable-next-line no-console
    console.log(`Alerts: off (${why})`);
    return null;
  };
  if (!publicKey || !privateKey) return off('VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are not both set');
  if (!isPair(publicKey, privateKey)) return off('VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are not a matching pair');
  const subject = env.VAPID_SUBJECT?.trim() || DEFAULT_SUBJECT;
  if (!URL.canParse(subject) || !['https:', 'mailto:'].includes(new URL(subject).protocol)) return off('VAPID_SUBJECT must start with https: or mailto:');
  // eslint-disable-next-line no-console
  console.log('Alerts: on');
  return { subject, publicKey, privateKey };
}

/** With two halves of different pairs every alert would be refused, one by one, in the background. */
function isPair(publicKey: string, privateKey: string): boolean {
  if (!/^[\w-]+$/.test(privateKey) || Buffer.from(privateKey, 'base64url').length !== 32) return false;
  try {
    const curve = createECDH('prime256v1');
    curve.setPrivateKey(Buffer.from(privateKey, 'base64url'));
    return curve.getPublicKey().toString('base64url') === publicKey;
  } catch {
    return false;
  }
}
