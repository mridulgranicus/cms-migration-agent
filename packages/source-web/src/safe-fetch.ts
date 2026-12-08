import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { Agent, fetch as undiciFetch, type Dispatcher } from "undici";

import { hostMatchesExactOrWww } from "@cms-migrator/core-ir";

export class SafeFetchError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "SafeFetchError";
  }
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let out = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    out = (out << 8) | n;
  }
  return out >>> 0;
}

function inCidr4(ipInt: number, base: string, prefix: number): boolean {
  const baseInt = ipv4ToInt(base);
  if (baseInt === null) return false;
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

/**
 * Blocks loopback, RFC1918, CGNAT, link-local / cloud IMDS, multicast,
 * documentation ranges, 240/4 reserved, broadcast, 6to4, Teredo, site-local,
 * ULA, and IPv4-mapped IPv6 addresses.
 */
export function isBlockedIp(ipRaw: string, options?: { allowLocalhost?: boolean }): boolean {
  const ip = ipRaw.trim().toLowerCase().replace(/^\[|\]$/g, "").split("%")[0] ?? "";
  const version = isIP(ip);
  if (version === 0) return true;

  if (version === 4) {
    const n = ipv4ToInt(ip);
    if (n === null) return true;
    if (inCidr4(n, "127.0.0.0", 8)) return !options?.allowLocalhost;
    return (
      inCidr4(n, "0.0.0.0", 8) ||
      inCidr4(n, "10.0.0.0", 8) ||
      inCidr4(n, "100.64.0.0", 10) ||
      inCidr4(n, "169.254.0.0", 16) ||
      inCidr4(n, "172.16.0.0", 12) ||
      inCidr4(n, "192.0.0.0", 24) ||
      inCidr4(n, "192.0.2.0", 24) ||
      inCidr4(n, "192.168.0.0", 16) ||
      inCidr4(n, "198.18.0.0", 15) ||
      inCidr4(n, "198.51.100.0", 24) ||
      inCidr4(n, "203.0.113.0", 24) ||
      inCidr4(n, "224.0.0.0", 4) ||
      inCidr4(n, "240.0.0.0", 4) ||
      ip === "255.255.255.255"
    );
  }

  // IPv6
  if (ip === "::1") return !options?.allowLocalhost;
  if (ip === "::") return true;

  // IPv4-mapped (::ffff:a.b.c.d or ::ffff:xxxx:xxxx)
  if (ip.startsWith("::ffff:")) {
    const tail = ip.slice(7);
    if (isIP(tail) === 4) return isBlockedIp(tail, options);
    const hexParts = tail.split(":");
    if (hexParts.length === 2) {
      const hi = Number.parseInt(hexParts[0]!, 16);
      const lo = Number.parseInt(hexParts[1]!, 16);
      if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
        const mapped = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
        return isBlockedIp(mapped, options);
      }
    }
    return true;
  }

  // Expand first 32 bits for prefix checks
  const firstGroup = Number.parseInt(ip.split(":")[0] || "0", 16);
  const secondGroup = Number.parseInt(ip.split(":")[1] || "0", 16);
  if (Number.isNaN(firstGroup)) return true;

  // fc00::/7 (ULA), fe80::/10 (link-local), fec0::/10 (deprecated site-local), ff00::/8 (multicast)
  if ((firstGroup & 0xfe00) === 0xfc00) return true;
  if ((firstGroup & 0xffc0) === 0xfe80) return true;
  if ((firstGroup & 0xffc0) === 0xfec0) return true;
  if ((firstGroup & 0xff00) === 0xff00) return true;
  // 2002::/16 (6to4 — can embed private/IMDS IPv4)
  if (firstGroup === 0x2002) return true;
  // 2001:0000::/32 (Teredo) and 2001:db8::/32 (documentation)
  if (firstGroup === 0x2001 && (secondGroup === 0x0000 || secondGroup === 0x0db8)) return true;
  // 64:ff9b::/96 (NAT64 well-known prefix)
  if (firstGroup === 0x0064 && secondGroup === 0xff9b) return true;

  return false;
}

export type SafeFetchOptions = {
  allowedRootDomains: readonly string[];
  allowLocalhost?: boolean;
  maxBytes?: number;
  maxRedirects?: number;
  timeoutMs?: number;
  headers?: Record<string, string>;
  dispatcherOverride?: Dispatcher;
};

export type SafeFetchResult = {
  finalUrl: string;
  status: number;
  contentType: string;
  body: Uint8Array;
};

function hostMatchesAny(hostname: string, allowed: readonly string[]): boolean {
  if (allowed.length === 0) return false;
  return allowed.some((root) => hostMatchesExactOrWww(hostname, root));
}

export async function safeFetch(
  rawUrl: string,
  options: SafeFetchOptions,
): Promise<SafeFetchResult> {
  const maxBytes = options.maxBytes ?? 10 * 1024 * 1024;
  const maxRedirects = options.maxRedirects ?? 5;
  const timeoutMs = options.timeoutMs ?? 15_000;

  let currentUrl = rawUrl.trim();
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    let parsed: URL;
    try {
      parsed = new URL(currentUrl);
    } catch {
      throw new SafeFetchError("invalid_url", `Invalid URL: ${currentUrl}`);
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new SafeFetchError("invalid_scheme", `Unsupported scheme: ${parsed.protocol}`);
    }
    if (parsed.username || parsed.password) {
      throw new SafeFetchError("credentials_in_url", "URLs with embedded credentials are forbidden.");
    }
    if (!hostMatchesAny(parsed.hostname, options.allowedRootDomains)) {
      throw new SafeFetchError(
        "host_not_allowed",
        `Host "${parsed.hostname}" is not in allowed root domains.`,
      );
    }

    const resolved =
      isIP(parsed.hostname) !== 0
        ? [{ address: parsed.hostname, family: isIP(parsed.hostname) }]
        : await lookup(parsed.hostname, { all: true, verbatim: true });

    if (resolved.length === 0) {
      throw new SafeFetchError("dns_failed", `Could not resolve host "${parsed.hostname}".`);
    }
    for (const addr of resolved) {
      if (isBlockedIp(addr.address, { allowLocalhost: options.allowLocalhost })) {
        throw new SafeFetchError(
          "blocked_ip",
          `Resolved IP "${addr.address}" for "${parsed.hostname}" is blocked.`,
        );
      }
    }

    const pinned = resolved[0]!;
    const pinnedAgent =
      options.dispatcherOverride ??
      new Agent({
        connect: {
          lookup: (_hostname, _opts, cb) => {
            cb(null, [{ address: pinned.address, family: pinned.family }]);
          },
        },
      });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await undiciFetch(parsed.toString(), {
        method: "GET",
        redirect: "manual",
        headers: options.headers,
        signal: controller.signal,
        dispatcher: pinnedAgent,
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) {
          throw new SafeFetchError("redirect_missing_location", "Redirect response had no Location header.");
        }
        currentUrl = new URL(location, parsed).toString();
        continue;
      }

      const chunks: Uint8Array[] = [];
      let total = 0;
      if (res.body) {
        for await (const chunk of res.body) {
          const buf = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
          total += buf.byteLength;
          if (total > maxBytes) {
            throw new SafeFetchError("max_bytes_exceeded", `Response exceeded ${maxBytes} bytes.`);
          }
          chunks.push(buf);
        }
      }
      const body = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        body.set(c, offset);
        offset += c.byteLength;
      }
      return {
        finalUrl: parsed.toString(),
        status: res.status,
        contentType: res.headers.get("content-type") ?? "application/octet-stream",
        body,
      };
    } finally {
      clearTimeout(timer);
      if (!options.dispatcherOverride) {
        await pinnedAgent.close().catch(() => {});
      }
    }
  }

  throw new SafeFetchError("too_many_redirects", `Exceeded ${maxRedirects} redirects.`);
}
