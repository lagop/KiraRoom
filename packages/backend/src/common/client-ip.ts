/**
 * The address a request came from, by the same rule as the rate limiter
 * (guards/throttler-behind-proxy.guard.ts): `req.ip`, which Express derives
 * from X-Forwarded-For only through the hops in TRUSTED_PROXIES
 * (http-hardening.ts). Reading the header's first value instead took
 * whatever the client wrote in it, so an IP kept as evidence of a consent
 * proved nothing.
 */
export function clientIp(req: { ip?: string; socket?: { remoteAddress?: string } } | null | undefined): string {
  return req?.ip || req?.socket?.remoteAddress || "";
}

/**
 * What an address is counted by in the limits. An IPv6 customer is handed a
 * whole /64 and can write from any of its 2^64 addresses, so those count as
 * one; an IPv4 address written as IPv6 (::ffff:1.2.3.4) counts as itself.
 */
export function addressKey(ip: string): string {
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (v4) return v4[1];
  if (!ip.includes(":")) return ip;
  const [head, tail] = ip.split("%")[0].toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}
