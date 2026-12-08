import { describe, expect, it } from "vitest";

import { isBlockedIp, sanitizeHtmlFragment } from "@cms-migrator/source-web";

describe("SSRF IP blocklist (hardened IPv4 + IPv6)", () => {
  it("blocks RFC1918, loopback, IMDS, CGNAT, 240/4, broadcast, doc ranges, 6to4, Teredo, site-local", () => {
    const blocked = [
      "127.0.0.1",
      "10.0.0.1",
      "172.16.0.1",
      "192.168.1.1",
      "100.64.0.1",
      "169.254.169.254",
      "192.0.2.1",
      "198.51.100.5",
      "203.0.113.9",
      "240.0.0.1",
      "255.255.255.255",
      "::1",
      "::",
      "::ffff:169.254.169.254",
      "fc00::1",
      "fe80::1",
      "fec0::1",
      "2002:a9fe:a9fe::1",
      "2001:0000:4136:e378::1",
      "2001:db8::1",
    ];
    for (const ip of blocked) {
      expect(isBlockedIp(ip), ip).toBe(true);
    }
  });

  it("allows public IPv4 and IPv6 addresses and honors allowLocalhost only for loopback", () => {
    expect(isBlockedIp("93.184.216.34")).toBe(false);
    expect(isBlockedIp("2606:2800:220:1:248:1893:25c8:1946")).toBe(false);
    expect(isBlockedIp("127.0.0.1", { allowLocalhost: true })).toBe(false);
    expect(isBlockedIp("169.254.169.254", { allowLocalhost: true })).toBe(true);
  });

  it("strips scripts, event handlers, inline styles, and javascript: URIs", () => {
    const out = sanitizeHtmlFragment(
      `<h1 style="color:red" onclick="evil()">Title</h1><script>alert(1)</script><a href="javascript:alert(2)">Bad</a>`,
    );
    expect(out).not.toContain("<script");
    expect(out).not.toContain("onclick");
    expect(out).not.toContain("style=");
    expect(out).not.toContain("javascript:");
    expect(out).toContain("<h1>Title</h1>");
  });
});
