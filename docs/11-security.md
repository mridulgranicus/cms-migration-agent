# 11. Security model

## Principles

1. **Fail closed** — production refuses missing secrets and dangerous toggles  
2. **Least privilege** — IAM task role scoped to Bedrock/S3/Secrets; CMS OAuth draft-only  
3. **No self-approval** — destructive and weak-taxonomy paths terminate for humans  
4. **Draft-only writes** — never auto-publish  
5. **SSRF-resistant scraping** — DNS pin + reserved IP blocklist  
6. **Secrets hygiene** — encrypt at rest; redact in logs  

## Authentication & authorization

| Layer | Mechanism |
|---|---|
| Operators | OIDC (Cognito / Entra / Okta) |
| Roles | Admin / User from groups or claims |
| Dev bypass | `FLUE_DEV_AUTH_BYPASS` only in `development`/`test` |
| Session | HMAC-signed cookies (`SESSION_SIGNING_KEY`) |
| Redirects | `safeReturnTo` blocks open redirects / control chars |

## Scraping (`safeFetch`)

Blocks:

- Loopback (unless explicitly allowed in dev)
- RFC1918, CGNAT, link-local, cloud IMDS (`169.254.169.254`)
- Documentation / multicast / ULA / site-local / IPv4-mapped IPv6
- Credentialed URLs, non-http(s), host ≠ project `rootDomain` (exact or `www.`)

DNS is resolved then pinned for the connection; redirects are re-validated per hop.

## Agent / LLM controls

| Control | Implementation |
|---|---|
| Tool gating | Execution tools unmounted until `verify_plan` ok |
| Host lock | One source URL; must match `rootDomain` |
| Taxonomy | Controlled vocab; low confidence → HITL |
| Components | Only registered SDC/Paragraph types |
| Durability | CMS side effects inside `step.do` (no duplicate writes on retry) |
| Deletes | `useApprovalGate` + `terminate: true` |

## Cryptography

| Asset | Protection |
|---|---|
| Project secrets | AES-256-GCM (`APP_ENCRYPTION_KEY`) |
| Cloud secrets | AWS Secrets Manager + KMS |
| Session cookie | HMAC |
| Media | S3 SSE + private bucket |

`redactDeep` strips known secrets from structured logs when used by callers.

## CMS credentials

Drupal Simple OAuth client should be limited to scopes needed for:

- Creating/updating unpublished nodes & paragraphs  
- Reading taxonomy terms  
- Creating media & redirects  

Never grant anonymous publish. Rotate client secrets via Secrets Manager.

## Threat notes

| Threat | Mitigation |
|---|---|
| Prompt injection → delete prod content | Draft-only + HITL delete; deny sticks |
| Prompt injection → scrape IMDS | `safeFetch` IP blocklist |
| Stolen task role | Least-privilege IAM; no `iam:PassRole` wildcards |
| Supply chain | Lockfile; private ECR; non-root image |
| Open redirect after login | `safeReturnTo` |

Next: [API reference](./12-api-reference.md).
