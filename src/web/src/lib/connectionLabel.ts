import type { ConnectionStatus } from './useLiveMatch.js';

export function connectionLabel(connection: ConnectionStatus): string {
  if (connection === 'open') return 'Live';
  if (connection === 'polling') return 'Updating every few seconds';
  return 'Reconnecting';
}
