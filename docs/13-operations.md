# 13. Operations & troubleshooting

## Day-2 operations

| Task | How |
|---|---|
| Health | `GET /health`; ALB target health; Docker HEALTHCHECK |
| Logs | CloudWatch Logs from ECS task stdout |
| Metrics | ALB 5xx, Bedrock `ThrottlingException`, SQS DLQ depth, RDS CPU/connections |
| Secrets rotation | Rotate in Secrets Manager → new task deployment (execution role injects on start) |
| Model change | Edit `config/models.yaml` → rebuild/redeploy image (or mount config volume) |
| Taxonomy change | Update YAML → reload via `load_taxonomy_manifest` or redeploy project runtime |
| Scale-out | ECS desired count; for bulk use SQS workers |

## Runbooks

### Plan verification fails

1. Read `gaps` from `verify_plan` output  
2. Common causes: unknown tool name; source host ≠ `rootDomain`; missing steps  
3. Fix plan with `patch_plan_steps` and re-verify  

### Taxonomy validation fails

1. Ensure all `required` vocabularies are assigned  
2. Confirm term ids exist in the loaded registry  
3. For Drupal, confirm live terms exist so `externalId` can sync  
4. Low confidence → approve via `/api/approvals/...`  

### Bedrock access denied

1. Confirm task role includes `bedrock:InvokeModel` on the right model/inference-profile ARNs  
2. Confirm model access enabled in Bedrock console  
3. Confirm `AWS_REGION` matches  
4. Locally: `aws sts get-caller-identity` under the intended profile  

### SSRF / scrape errors

1. Check `SafeFetchError` code in logs  
2. Host must match `rootDomain`  
3. Private IPs are blocked by design  
4. Localhost only with `SCRAPING_ALLOW_LOCALHOST` in development  

### Draft missing in Drupal

1. Confirm OAuth token success  
2. Confirm Content Moderation allows creating `draft`  
3. Confirm Paragraph + taxonomy fields exist on the content type  
4. Inspect `step.do` errors — durable retry should not duplicate on success  

### Approval stuck

1. Confirm `approvalId` matches the pending record  
2. `POST /api/approvals/:conversationId` with `approve` or `deny`  
3. Denied deletes must not be retried by the agent  

## Testing

```bash
npm run typecheck
npm test
```

Suites cover IR/taxonomy, SSRF, Drupal adapter, Heroku→headless, config hardening, model factory, and FLUE e2e with a faux provider.

## Backup & DR

| Asset | Strategy |
|---|---|
| RDS | Automated snapshots; PITR |
| S3 media | Versioning + replication if required |
| IR documents | Contained in `migration_documents` — restore DB restores migration history |
| Secrets | Secrets Manager replica / recovery window |

## Cost controls

- `MAX_SESSION_COST_USD` soft cap per session  
- Prefer Haiku-class models for `general` role  
- Batch with SQS concurrency limits  
- Deduplicate media via SHA-256 to reduce uploads  

Next: [Extending](./14-extending.md).
