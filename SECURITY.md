# Security policy

SocialPublish is a public repository under active development. The current demo does not connect social accounts or publish content, and its local API must not be exposed publicly.

## Report a vulnerability privately

Use [GitHub private vulnerability reporting](https://github.com/jerkan685/social-publish/security/advisories/new). Describe the affected revision, steps to reproduce using synthetic data, impact, and a minimal safe demonstration. Do not include live access/refresh tokens, secrets, customer videos or personal information. If a credential may have been exposed, revoke or rotate it with its provider promptly; deleting a file does not remove it from Git history.

Please do not publish an exploit or confidential details in a public issue. Maintainers will triage the report and determine remediation and disclosure. No bounty or response-time guarantee is offered.

## Security scope

See the [threat model and release gates](docs/SECURITY-THREAT-MODEL.md) and [QA evidence](docs/QA-SECURITY-RESULTS.md). Passing local tests or static scanners does not prove production security. OAuth, authenticated multi-tenant storage, provider calls, signed webhooks, secret management and deployment must be verified before production.
