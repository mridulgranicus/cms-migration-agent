# 7. AWS IAM integration

Prefer **IAM roles for ECS tasks** over long-lived access keys. The migration agent’s default models use **Amazon Bedrock**; media uses **S3**; secrets use **Secrets Manager** (+ KMS). Drupal OAuth client secrets should also live in Secrets Manager, not in the image.

## Role map

```mermaid
flowchart TB
  subgraph Human
    Eng[Engineers]
  end

  subgraph CI
    GHA[GitHub/GitLab OIDC]
  end

  subgraph Runtime
    ExecRole[ECS Task Execution Role]
    TaskRole[ECS Task Role<br/>cms-migrator-task]
  end

  Eng -->|SSO break-glass| Admin[Admin role]
  GHA -->|AssumeRoleWithWebIdentity| Push[ECR push / deploy role]
  ExecRole -->|pull image, inject secrets| ECS[Fargate task]
  TaskRole -->|Bedrock S3 SM KMS| AWS[AWS APIs]
  ECS --> TaskRole
```

| Role | Used by | Purpose |
|---|---|---|
| **ECS task execution role** | ECS agent | Pull from ECR; write logs; **retrieve** Secrets Manager values for container env |
| **ECS task role** (`cms-migrator-task`) | Application code | Bedrock InvokeModel, S3 object R/W, optional Secrets Manager GetSecretValue for project secrets |
| **Deploy role** | CI | Push ECR, update ECS service |
| **Human admin** | Break-glass | Full account ops — not attached to the task |

## Task role — least-privilege example

Replace account, region, bucket, and secret ARNs.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "BedrockInvoke",
      "Effect": "Allow",
      "Action": [
        "bedrock:InvokeModel",
        "bedrock:InvokeModelWithResponseStream"
      ],
      "Resource": [
        "arn:aws:bedrock:us-east-1::foundation-model/*",
        "arn:aws:bedrock:us-east-1:123456789012:inference-profile/*"
      ]
    },
    {
      "Sid": "S3Media",
      "Effect": "Allow",
      "Action": [
        "s3:GetObject",
        "s3:PutObject",
        "s3:AbortMultipartUpload",
        "s3:ListBucketMultipartUploads",
        "s3:ListMultipartUploadParts"
      ],
      "Resource": [
        "arn:aws:s3:::org-cms-migrator-media",
        "arn:aws:s3:::org-cms-migrator-media/projects/*"
      ]
    },
    {
      "Sid": "SecretsRead",
      "Effect": "Allow",
      "Action": ["secretsmanager:GetSecretValue"],
      "Resource": [
        "arn:aws:secretsmanager:us-east-1:123456789012:secret:cms-migrator/*"
      ]
    },
    {
      "Sid": "KmsDecryptForSecretsAndS3",
      "Effect": "Allow",
      "Action": ["kms:Decrypt", "kms:DescribeKey", "kms:GenerateDataKey"],
      "Resource": [
        "arn:aws:kms:us-east-1:123456789012:key/YOUR-KEY-ID"
      ],
      "Condition": {
        "StringEquals": {
          "kms:ViaService": [
            "secretsmanager.us-east-1.amazonaws.com",
            "s3.us-east-1.amazonaws.com"
          ]
        }
      }
    }
  ]
}
```

### Bedrock notes

- Enable model access in the Bedrock console for the Claude (or other) models listed in `config/models.yaml`.
- If you use **inference profiles** / cross-region profiles, include those ARNs explicitly.
- No `AWS_ACCESS_KEY_ID` is required in the task when the task role is attached — the AWS SDK default provider chain uses the role.

### Deny IMDS abuse from scrapes

Application-level `safeFetch` already blocks link-local / IMDS ranges. Still:

- Prefer **IMDSv2** required on ECS
- Do not grant the task role broad `iam:*` or `sts:AssumeRole` to unrelated accounts

## Task execution role

Standard ECS permissions plus secret injection:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "ecr:GetAuthorizationToken",
        "ecr:BatchCheckLayerAvailability",
        "ecr:GetDownloadUrlForLayer",
        "ecr:BatchGetImage",
        "logs:CreateLogStream",
        "logs:PutLogEvents"
      ],
      "Resource": "*"
    },
    {
      "Effect": "Allow",
      "Action": ["secretsmanager:GetSecretValue"],
      "Resource": [
        "arn:aws:secretsmanager:us-east-1:123456789012:secret:cms-migrator/app/*"
      ]
    },
    {
      "Effect": "Allow",
      "Action": ["kms:Decrypt"],
      "Resource": ["arn:aws:kms:us-east-1:123456789012:key/YOUR-KEY-ID"]
    }
  ]
}
```

Wire secrets in the task definition:

```json
"secrets": [
  { "name": "APP_ENCRYPTION_KEY", "valueFrom": "arn:aws:secretsmanager:...:secret:cms-migrator/app/encryption" },
  { "name": "OIDC_CLIENT_SECRET", "valueFrom": "arn:aws:secretsmanager:...:secret:cms-migrator/app/oidc" },
  { "name": "DATABASE_URL", "valueFrom": "arn:aws:secretsmanager:...:secret:cms-migrator/app/database" }
]
```

## Secrets layout (recommended)

```text
cms-migrator/app/encryption          # APP_ENCRYPTION_KEY
cms-migrator/app/session             # SESSION_SIGNING_KEY
cms-migrator/app/oidc                # OIDC_CLIENT_SECRET
cms-migrator/app/database            # DATABASE_URL
cms-migrator/projects/{projectId}/drupal-oauth
```

Store Drupal Simple OAuth client id/secret in the project secret; reference ARN on `projects.secrets_manager_arn`. At runtime, decrypt into memory only — never log.

Application-level AES-GCM (`APP_ENCRYPTION_KEY`) can wrap additional per-project blobs in `target_secrets_encrypted` for defense in depth.

## OIDC / Cognito for operators

1. Create an App Client (confidential) for the migrator UI/API.  
2. Set callback to `OIDC_REDIRECT_URI`.  
3. Map Cognito groups → `OIDC_ADMIN_GROUP_IDS` / `OIDC_USER_GROUP_IDS`.  
4. Keep `OIDC_ALLOW_ALL_TENANT_USERS=false` unless every IdP user should be a User.

ALB can optionally enforce Cognito authenticate **before** traffic reaches the task (defense in depth alongside app OIDC).

## CI deploy role (GitHub / GitLab OIDC)

Trust policy sketch (GitHub):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": { "Federated": "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com" },
      "Action": "sts:AssumeRoleWithWebIdentity",
      "Condition": {
        "StringEquals": {
          "token.actions.githubusercontent.com:aud": "sts.amazonaws.com"
        },
        "StringLike": {
          "token.actions.githubusercontent.com:sub": "repo:your-org/cms-migration-agent:*"
        }
      }
    }
  ]
}
```

Permissions: `ecr:PutImage`, `ecs:UpdateService`, `iam:PassRole` **only** for the execution/task roles above.

## Local AWS credentials

For laptop Bedrock against a real account:

```bash
aws sso login --profile migrator-dev
export AWS_PROFILE=migrator-dev
export AWS_REGION=us-east-1
```

Use a **dev** role scoped like the task role — never production admin keys on a laptop.

## IAM checklist

- [ ] Separate execution vs task roles  
- [ ] Bedrock resources match models/inference profiles in `config/models.yaml`  
- [ ] S3 prefix limited to `projects/*`  
- [ ] Secrets ARNs namespaced under `cms-migrator/`  
- [ ] KMS via-service conditions  
- [ ] No static AWS keys in task env when using roles  
- [ ] CI uses OIDC assume-role, not long-lived keys  

Next: [Module-level details](./08-modules.md).
