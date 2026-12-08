import { createHash, createHmac } from "node:crypto";

import {
  loadModelProviderConfig,
  type ModelProviderConfig,
} from "./models/provider-config.js";

export class ConfigError extends Error {
  readonly problems: readonly string[];
  constructor(problems: string[]) {
    super(`Invalid CMS migration agent configuration:\n - ${problems.join("\n - ")}`);
    this.problems = problems;
    this.name = "ConfigError";
  }
}

export const DEV_CLIENT_SECRET = "dev-oidc-secret-do-not-use-in-prod";
const EXAMPLE_ENCRYPTION_KEY = "0123456789abcdef".repeat(4);

export type OidcConfig = {
  issuerUrl: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  adminRole: string;
  userRole: string;
  adminGroupIds: string[];
  userGroupIds: string[];
  cookieSecure: boolean;
  devBypassEnabled: boolean;
  sessionSecret: string;
  allowAllTenantUsers: boolean;
};

export type AppConfig = {
  nodeEnv: string;
  port: number;
  databaseUrl: string;
  s3MediaBucket: string;
  awsRegion: string;
  encryptionKey: Buffer;
  oidc: OidcConfig;
  models: {
    orchestrator: string;
    general: string;
    code: string;
  };
  /** Pluggable Bedrock / Claude / OpenAI / Cursor-gateway / local-agent bindings. */
  modelProviders: ModelProviderConfig;
  limits: {
    maxSessionCostUsd: number;
  };
  scraping: {
    allowLocalhost: boolean;
  };
};

function splitCsv(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function resolveSessionSecret(raw: string, clientSecret: string): string {
  if (raw) return raw;
  return createHmac("sha256", clientSecret).update("cms-migrator:session-cookie:v1").digest("hex");
}

function resolveEncryptionKey(raw: string, fallbackSecret: string): Buffer {
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, "hex");
  if (raw.length >= 32) {
    const b64 = Buffer.from(raw, "base64");
    if (b64.length === 32) return b64;
    return createHash("sha256").update(raw, "utf8").digest();
  }
  return createHash("sha256").update(fallbackSecret || "dev-default-key", "utf8").digest();
}

/**
 * Fail-closed configuration loader.
 * An unset NODE_ENV is treated as `production`. Only `development` and `test`
 * allow dev defaults or dev switches.
 */
export function loadAppConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = (env.NODE_ENV ?? "").trim().toLowerCase() || "production";
  const devLike = nodeEnv === "development" || nodeEnv === "test";

  const issuerUrl = (env.OIDC_ISSUER_URL ?? "").trim();
  const clientId = (env.OIDC_CLIENT_ID ?? "").trim();
  const clientSecretRaw = (env.OIDC_CLIENT_SECRET ?? "").trim();
  const clientSecret = clientSecretRaw || DEV_CLIENT_SECRET;
  const redirectUri = (env.OIDC_REDIRECT_URI ?? "").trim() || "http://localhost:3000/auth/callback";
  const encryptionKeyRaw = (env.APP_ENCRYPTION_KEY ?? "").trim();
  const sessionKeyRaw = (env.SESSION_SIGNING_KEY ?? "").trim();

  if (!devLike) {
    const problems: string[] = [];
    if (!issuerUrl) problems.push("OIDC_ISSUER_URL must be set.");
    if (!clientId) problems.push("OIDC_CLIENT_ID must be set.");
    if (!clientSecretRaw || clientSecretRaw === DEV_CLIENT_SECRET) {
      problems.push("OIDC_CLIENT_SECRET must be set to a real secret.");
    }
    if (!env.OIDC_REDIRECT_URI?.trim()) problems.push("OIDC_REDIRECT_URI must be set.");
    const keyOk = /^[0-9a-fA-F]{64}$/.test(encryptionKeyRaw) || encryptionKeyRaw.length >= 32;
    if (!keyOk) {
      problems.push("APP_ENCRYPTION_KEY must be 64 hex chars or at least 32 characters.");
    } else if (encryptionKeyRaw.toLowerCase() === EXAMPLE_ENCRYPTION_KEY) {
      problems.push("APP_ENCRYPTION_KEY must not be the public example key.");
    }
    if (sessionKeyRaw && sessionKeyRaw.length < 32) {
      problems.push("SESSION_SIGNING_KEY must be at least 32 characters when set.");
    }
    if (env.FLUE_DEV_AUTH_BYPASS === "true") {
      problems.push(`FLUE_DEV_AUTH_BYPASS=true is forbidden when NODE_ENV="${nodeEnv}".`);
    }
    if (env.SCRAPING_ALLOW_LOCALHOST === "true") {
      problems.push(`SCRAPING_ALLOW_LOCALHOST=true is forbidden when NODE_ENV="${nodeEnv}".`);
    }
    if (problems.length > 0) throw new ConfigError(problems);
  }

  let modelProviders: ModelProviderConfig;
  try {
    modelProviders = loadModelProviderConfig(env);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ConfigError([message]);
  }

  const cookieSecureRaw = (env.COOKIE_SECURE ?? "auto").trim().toLowerCase();
  const cookieSecure =
    cookieSecureRaw === "true" ||
    (cookieSecureRaw !== "false" && (nodeEnv === "production" || redirectUri.startsWith("https://")));

  return {
    nodeEnv,
    port: Number.parseInt(env.PORT ?? "3000", 10) || 3000,
    databaseUrl: (env.DATABASE_URL ?? "").trim(),
    s3MediaBucket: (env.S3_MEDIA_BUCKET ?? "").trim(),
    awsRegion: (env.AWS_REGION ?? "us-east-1").trim(),
    encryptionKey: resolveEncryptionKey(encryptionKeyRaw, clientSecret),
    oidc: {
      issuerUrl,
      clientId,
      clientSecret,
      redirectUri,
      adminRole: (env.OIDC_ADMIN_ROLE ?? "Admin").trim() || "Admin",
      userRole: (env.OIDC_USER_ROLE ?? "User").trim() || "User",
      adminGroupIds: splitCsv(env.OIDC_ADMIN_GROUP_IDS),
      userGroupIds: splitCsv(env.OIDC_USER_GROUP_IDS),
      cookieSecure,
      devBypassEnabled: devLike && (env.FLUE_DEV_AUTH_BYPASS === "true" || nodeEnv === "test"),
      sessionSecret: resolveSessionSecret(sessionKeyRaw, clientSecret),
      allowAllTenantUsers: env.OIDC_ALLOW_ALL_TENANT_USERS === "true",
    },
    models: { ...modelProviders.roles },
    modelProviders,
    limits: {
      maxSessionCostUsd: Number.parseFloat(env.MAX_SESSION_COST_USD ?? "4.0") || 4.0,
    },
    scraping: {
      allowLocalhost: devLike && env.SCRAPING_ALLOW_LOCALHOST === "true",
    },
  };
}

/**
 * Hardened post-login redirect sanitizer.
 * Rejects control characters (including tabs/CR/LF), backslashes, protocol-relative
 * URLs (`//evil.example`), and anything that does not parse as a same-origin path.
 */
export function safeReturnTo(value: unknown, fallback = "/conversations"): string {
  if (typeof value !== "string") return fallback;
  // Reject any ASCII control character (\x00-\x1f, \x7f) or backslash to prevent browser URL-parser bypasses.
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return fallback;
  const trimmed = value.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return fallback;
  try {
    const resolved = new URL(trimmed, "https://app.invalid");
    if (resolved.origin !== "https://app.invalid") return fallback;
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return fallback;
  }
}

let cachedConfig: AppConfig | null = null;

export function getAppConfig(): AppConfig {
  if (!cachedConfig) cachedConfig = loadAppConfig();
  return cachedConfig;
}

export function resetAppConfigForTests(overrides?: NodeJS.ProcessEnv): AppConfig {
  cachedConfig = loadAppConfig(overrides ?? { NODE_ENV: "test" });
  return cachedConfig;
}
