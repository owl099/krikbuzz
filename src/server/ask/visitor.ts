import { isIPv6 } from 'node:net';

/**
 * Who a guest is, for counting: their address. Behind Railway every request
 * comes from Railway's own proxy, which puts the visitor's address in
 * X-Real-IP. Anywhere else that header is just something a visitor typed.
 *
 * One home or phone gets a whole block of IPv6 addresses, so only the first
 * half counts.
 */
export function visitorAddress(request: { ip: string; headers: Record<string, unknown> }, behindRailway: boolean): string {
  const real = request.headers['x-real-ip'];
  const ip = behindRailway && typeof real === 'string' && real.trim() ? real.trim() : request.ip;
  if (!isIPv6(ip) || ip.includes('.')) return ip.replace(/^::ffff:/i, '');
  const [head = '', tail] = ip.split('::') as [string, string?];
  const start = head.split(':').filter(Boolean);
  const end = tail?.split(':').filter(Boolean) ?? [];
  const full = tail === undefined ? start : [...start, ...Array<string>(8 - start.length - end.length).fill('0'), ...end];
  return `${full.slice(0, 4).map((part) => parseInt(part, 16).toString(16)).join(':')}::/64`;
}
