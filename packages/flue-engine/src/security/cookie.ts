import { createHmac, timingSafeEqual } from "node:crypto";

export function sealCookieValue(payload: unknown, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", secret).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

export function openCookieValue<T extends { exp: number }>(
  raw: string | undefined,
  secret: string,
): T | null {
  if (!raw) return null;
  const dot = raw.indexOf(".");
  if (dot <= 0) return null;
  const encoded = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const expected = createHmac("sha256", secret).update(encoded).digest("base64url");
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as T;
    if (typeof parsed.exp !== "number" || Date.now() >= parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function resolveAccessRoles(
  claims: Record<string, unknown> | null | undefined,
  oidc: {
    adminRole: string;
    userRole: string;
    adminGroupIds: string[];
    userGroupIds: string[];
    allowAllTenantUsers: boolean;
  },
): Array<"Admin" | "User"> {
  const toStrings = (val: unknown): string[] =>
    Array.isArray(val) ? val.map((x) => String(x).trim()).filter(Boolean) : [];
  const tokenRoles = toStrings(claims?.roles);
  const tokenGroups = toStrings(claims?.groups);
  const adminGroups = new Set(oidc.adminGroupIds.map((g) => g.toLowerCase()));
  const userGroups = new Set(oidc.userGroupIds.map((g) => g.toLowerCase()));

  const roles = new Set<"Admin" | "User">();
  if (
    tokenRoles.some((r) => r.toLowerCase() === oidc.adminRole.toLowerCase()) ||
    tokenGroups.some((g) => adminGroups.has(g.toLowerCase()))
  ) {
    roles.add("Admin");
    roles.add("User");
  }
  if (
    tokenRoles.some((r) => r.toLowerCase() === oidc.userRole.toLowerCase()) ||
    tokenGroups.some((g) => userGroups.has(g.toLowerCase()))
  ) {
    roles.add("User");
  }
  if (roles.size === 0 && oidc.allowAllTenantUsers) {
    roles.add("User");
  }
  return [...roles];
}
