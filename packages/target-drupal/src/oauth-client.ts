/**
 * Drupal 10/11 JSON:API + Simple OAuth (OAuth2 client_credentials) HTTP client.
 *
 * Credentials stay on the host; any error messages are redacted before they can
 * reach an LLM tool result.
 */

export type DrupalAuthConfig =
  | {
      mode: "oauth2_client_credentials";
      tokenUrl?: string;
      clientId: string;
      clientSecret: string;
      scope?: string;
    }
  | {
      mode: "bearer";
      token: string;
    };

export type DrupalClientConfig = {
  baseUrl: string;
  auth: DrupalAuthConfig;
  jsonApiPrefix?: string;
  fetchImpl?: typeof fetch;
};

export class DrupalApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "DrupalApiError";
  }
}

export class DrupalJsonApiClient {
  private readonly baseUrl: string;
  private readonly jsonApiPrefix: string;
  private readonly auth: DrupalAuthConfig;
  private readonly fetchImpl: typeof fetch;
  private cachedToken: { value: string; expiresAt: number } | null = null;

  constructor(config: DrupalClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.jsonApiPrefix = (config.jsonApiPrefix ?? "/jsonapi").replace(/\/+$/, "");
    this.auth = config.auth;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  private redact(text: string): string {
    const secrets =
      this.auth.mode === "oauth2_client_credentials"
        ? [this.auth.clientSecret, this.cachedToken?.value ?? ""]
        : [this.auth.token];
    let out = text;
    for (const s of secrets) {
      if (s && s.length >= 6) out = out.split(s).join("[REDACTED]");
    }
    return out;
  }

  private async getAccessToken(): Promise<string> {
    if (this.auth.mode === "bearer") return this.auth.token;

    if (this.cachedToken && Date.now() < this.cachedToken.expiresAt - 15_000) {
      return this.cachedToken.value;
    }

    const tokenUrl = this.auth.tokenUrl ?? `${this.baseUrl}/oauth/token`;
    const body = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: this.auth.clientId,
      client_secret: this.auth.clientSecret,
      ...(this.auth.scope ? { scope: this.auth.scope } : {}),
    });

    const res = await this.fetchImpl(tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    if (!res.ok) {
      const errText = this.redact(await res.text().catch(() => ""));
      throw new DrupalApiError(res.status, `Drupal OAuth2 token request failed (${res.status}): ${errText}`);
    }
    const json = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!json.access_token) {
      throw new DrupalApiError(502, "Drupal OAuth2 token response missing access_token.");
    }
    const ttlMs = Math.max(60, Number(json.expires_in ?? 300)) * 1000;
    this.cachedToken = { value: json.access_token, expiresAt: Date.now() + ttlMs };
    return json.access_token;
  }

  async requestJsonApi<T = unknown>(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    resourcePath: string,
    payload?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<T> {
    const token = await this.getAccessToken();
    const cleanPath = resourcePath.startsWith("/") ? resourcePath : `/${resourcePath}`;
    const url = `${this.baseUrl}${this.jsonApiPrefix}${cleanPath}`;

    const res = await this.fetchImpl(url, {
      method,
      headers: {
        accept: "application/vnd.api+json",
        authorization: `Bearer ${token}`,
        ...(payload !== undefined ? { "content-type": "application/vnd.api+json" } : {}),
        ...extraHeaders,
      },
      ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
    });

    if (!res.ok) {
      const errText = this.redact(await res.text().catch(() => ""));
      throw new DrupalApiError(
        res.status,
        `Drupal JSON:API ${method} ${cleanPath} failed (${res.status}): ${errText}`,
      );
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  async uploadBinary(
    resourcePath: string,
    filename: string,
    bytes: Uint8Array,
  ): Promise<{ data: { id: string; attributes?: Record<string, unknown> } }> {
    const token = await this.getAccessToken();
    const cleanPath = resourcePath.startsWith("/") ? resourcePath : `/${resourcePath}`;
    const url = `${this.baseUrl}${this.jsonApiPrefix}${cleanPath}`;
    const safeName = filename.replace(/[\r\n"\\/]/g, "_").trim() || "upload.bin";

    const res = await this.fetchImpl(url, {
      method: "POST",
      headers: {
        accept: "application/vnd.api+json",
        authorization: `Bearer ${token}`,
        "content-type": "application/octet-stream",
        "content-disposition": `file; filename="${safeName}"`,
      },
      body: Buffer.from(bytes),
    });

    if (!res.ok) {
      const errText = this.redact(await res.text().catch(() => ""));
      throw new DrupalApiError(
        res.status,
        `Drupal JSON:API binary upload ${cleanPath} failed (${res.status}): ${errText}`,
      );
    }
    return (await res.json()) as { data: { id: string; attributes?: Record<string, unknown> } };
  }
}
