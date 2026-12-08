import { describe, expect, it } from "vitest";

import {
  ConfigError,
  DEV_CLIENT_SECRET,
  loadAppConfig,
  openCookieValue,
  resolveAccessRoles,
  safeReturnTo,
  sealCookieValue,
} from "@cms-migrator/flue-engine";

const REAL_ENV = {
  OIDC_ISSUER_URL: "https://idp.example.org",
  OIDC_CLIENT_ID: "client-id-123",
  OIDC_CLIENT_SECRET: "real-oidc-client-secret-value",
  OIDC_REDIRECT_URI: "https://migrator.example.org/auth/callback",
  APP_ENCRYPTION_KEY: "9f1c2b7a4e6d8031a5b7c9d1e3f50712849a6bc0de1f23456789abcdef012345",
};

describe("Fail-closed config, cookie signing, role checks & open-redirect hardening", () => {
  it("treats unset NODE_ENV as production and refuses missing/example secrets", () => {
    expect(() => loadAppConfig({})).toThrow(ConfigError);
    expect(() =>
      loadAppConfig({ ...REAL_ENV, APP_ENCRYPTION_KEY: "0123456789abcdef".repeat(4) }),
    ).toThrow(ConfigError);
    expect(() =>
      loadAppConfig({ ...REAL_ENV, NODE_ENV: "production", FLUE_DEV_AUTH_BYPASS: "true" }),
    ).toThrow(ConfigError);
  });

  it("derives a separate session secret and rejects cookies forged with the dev or raw client secret", () => {
    const cfg = loadAppConfig({ ...REAL_ENV, NODE_ENV: "production" });
    expect(cfg.oidc.sessionSecret).not.toBe(cfg.oidc.clientSecret);
    const forged = sealCookieValue({ sub: "evil", exp: Date.now() + 60_000 }, DEV_CLIENT_SECRET);
    expect(openCookieValue(forged, cfg.oidc.sessionSecret)).toBeNull();
  });

  it("denies unmapped tenant users by default unless explicitly opted in", () => {
    const cfg = loadAppConfig({ ...REAL_ENV, NODE_ENV: "production" });
    expect(resolveAccessRoles({ sub: "u1" }, cfg.oidc)).toEqual([]);
    expect(resolveAccessRoles({ sub: "u1" }, { ...cfg.oidc, allowAllTenantUsers: true })).toEqual([
      "User",
    ]);
  });

  it("blocks open-redirect tab/control-char/backslash bypasses in safeReturnTo", () => {
    expect(safeReturnTo("/conversations")).toBe("/conversations");
    expect(safeReturnTo("/\t/evil.example")).toBe("/conversations");
    expect(safeReturnTo("//evil.example")).toBe("/conversations");
    expect(safeReturnTo("/\\evil.example")).toBe("/conversations");
    expect(safeReturnTo("https://evil.example")).toBe("/conversations");
  });
});
