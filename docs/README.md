# CMS Migration Agent — End-User Documentation

Welcome. This guide explains how the **Generic CMS Migration Agent** works, how to install and configure it locally or on AWS, and how its modules, taxonomy, models, security, and IAM integrations fit together.

Built on **[FLUE](https://flueframework.com/)** (`@flue/runtime` 2.3.1) and **Node.js 24**.

## Who this is for

| Audience | Start here |
|---|---|
| Operators / migration leads | [Overview](./01-overview.md) → [Migration flow](./03-migration-flow.md) → [Local install](./04-installation-local.md) |
| Platform / DevOps | [Architecture](./02-architecture.md) → [AWS deployment](./06-aws-deployment.md) → [AWS IAM](./07-aws-iam.md) → [Operations](./13-operations.md) |
| Developers extending adapters | [Modules](./08-modules.md) → [Extending](./14-extending.md) → [API reference](./12-api-reference.md) |
| Security / compliance | [Security](./11-security.md) → [IAM](./07-aws-iam.md) → [Configuration](./05-configuration.md) |

## Documentation map

1. [Overview — what the tool does](./01-overview.md)
2. [Architecture](./02-architecture.md)
3. [Migration flow (plan → extract → classify → draft)](./03-migration-flow.md)
4. [Install & run locally](./04-installation-local.md)
5. [Configuration reference](./05-configuration.md)
6. [Deploy on AWS](./06-aws-deployment.md)
7. [AWS IAM integration](./07-aws-iam.md)
8. [Module-level details](./08-modules.md)
9. [Taxonomy (optional; AI default context if omitted)](./09-taxonomy.md)
10. [AI model providers (config + Abstract Factory)](./10-model-providers.md)
11. [Security model](./11-security.md)
12. [HTTP API & agent tools](./12-api-reference.md)
13. [Operations & troubleshooting](./13-operations.md)
14. [Extending sources, targets, and factories](./14-extending.md)
15. [Decision audit & recreate](./15-decision-audit.md)
16. [Batch migration & unknown content types](./16-batch-and-unknown-types.md)

## Quick links in the repo

| Path | Purpose |
|---|---|
| [`README.md`](../README.md) | Short project summary |
| [`config/models.yaml`](../config/models.yaml) | AI model provider config |
| [`examples/drupal-sdc/`](../examples/drupal-sdc/) | Sample SDC components + `taxonomy.yaml` |
| [`apps/server/src/sql/001_schema.sql`](../apps/server/src/sql/001_schema.sql) | RDS PostgreSQL schema |
| [`infra/aws/README.md`](../infra/aws/README.md) | Concise Heroku → AWS hosting notes |
| [`.env.example`](../.env.example) | Environment variable template |
