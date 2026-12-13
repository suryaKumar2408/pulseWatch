# Security and quality review

## Summary

The review covered route authentication, authorization and workspace isolation; outbound URL handling; rendering and injection; secret handling; dependencies and CI; frontend browser controls; worker resilience; and test quality. Reported application issues were addressed with regression tests. The remaining risks are documented below.

## Findings and remediation

| Severity | Finding | Resolution |
|---|---|---|
| Medium | MEMBER users could trigger notification-channel test deliveries. | Restricted channel-management and test-delivery permission to OWNER; added authorization regression tests. |
| Medium | Notification retry was available with read permission despite causing an outbound side effect. | Added an OWNER-only `notification:retry` permission and denial tests. |
| Medium | Browser sessions persisted JWTs in `localStorage`. | Replaced persistence with an HttpOnly, SameSite=Strict cookie (Secure in production); frontend keeps user state in memory and clears legacy token keys. |
| Low | Email recipient and subject values could contain CR/LF characters; provider message text could be interpreted as markup. | Reject CR/LF in email headers; Slack sends plain text and Telegram omits HTML parsing. |
| Low | Production code used raw Prisma query APIs for state locking, analytics, and readiness checks. | Replaced those uses with Prisma model calls and serializable transactions; added a source-level regression test prohibiting raw-query calls. |
| Medium, unresolved | Backend dependencies retain moderate npm advisories in transitive `glob`, `minimatch`, and `qs` packages. | `npm audit fix` did not apply a compatible update. Automated suggested upgrades include breaking changes; review and upgrade these dependency chains separately. |
| Low, unresolved | Mutation tests do not adequately distinguish all generated mutants. | Added boundary tests for calendar-month validation and 500-character rule paths. The final score and remaining mutant counts are in the reports section. |

## Controls reviewed

- **Authorization and tenant isolation:** Route-level tests verify authentication, role permissions, input validation, and workspace scoping. The workspace isolation matrix is in [docs/WORKSPACES.md](docs/WORKSPACES.md). Invitation acceptance is token-bound and scopes its data inside the transaction.
- **Outbound requests:** User-controlled destinations flow through `safeFetch`, including monitor checks, probes, certificate inspection, webhooks, Slack, and test-now operations. The central policy resolves and pins addresses, blocks private/reserved targets, limits ports, and controls redirects. Tests cover redirects, DNS rebinding, port restrictions, timeout behavior, and certificate inspection.
- **Injection and SQL:** User-provided status, alert, and report text is rendered as text; frontend source checks prohibit HTML injection sinks. Email header line breaks are rejected. No raw Prisma query invocations remain in production source.
- **Secrets:** Vault encryption and response masking remain covered by tests. Gitleaks scanned the repository after test JWT fixtures were changed to runtime-generated values and reported no findings. Explicit scans of ignored environment files also reported no findings; no standalone log files were present in the repository.
- **Frontend:** Nginx sends a Content-Security-Policy and related security headers. Browser code does not read or persist JWTs; cookies carry the session.
- **Resilience:** Health-check jobs have a hard timeout and exhausted jobs are sent to a durable dead-letter queue with sanitized metadata. Database serialization conflicts rely on the existing queue retry behavior.
- **Dependencies and CI:** Backend and frontend lockfiles are committed. CI runs npm audit, builds, lint, coverage, Stryker, and Gitleaks; Dependabot is configured for npm workspaces and GitHub Actions. No clearly unused direct production dependency was identified in this review.

## Validation results

- Backend: `npm run test:coverage` — 749 passed, 1 skipped; 85.11% statements, 76.02% branches, 82.02% functions, 87.73% lines.
- Frontend: `npm run test:coverage` — 44 passed; 80.13% statements, 66.50% branches, 82.65% functions, 81.99% lines.
- Backend lint and Prisma build passed; lint reported six existing warnings. Frontend coverage passed; frontend build and lint passed earlier in this review.
- `npm audit --audit-level=high` passed for both workspaces. Backend reports 28 moderate advisories; frontend reports none. A non-forced `npm audit fix` did not resolve the backend advisories.
- Gitleaks reported no repository findings.
- Stryker completed for rules, `safeFetch`, state management, and monthly reports. Mutation score: 53.58% (62.47% among covered mutants); 1,126 killed, 692 survived, 306 without coverage, 26 timed out, and 17 runtime errors.
- One backend test was skipped locally because the optional migration integration database was unavailable. CI config provisions PostgreSQL for that integration test.

## Reports and remaining risks

- Backend coverage: `backend/coverage/lcov.info`
- Frontend coverage: `frontend/coverage/`
- Mutation results: `backend/reports/mutation/mutation.html` and `backend/reports/mutation/mutation.json`
- CI uploads coverage and mutation reports as workflow artifacts.

The principal unresolved risks are the moderate backend transitive dependency advisories and the mutation survivors, uncovered mutants, timeouts, and runtime errors. The mutation score is below the configured low threshold of 60%; the CI break threshold is currently 0, so this report does not fail CI on that score. The local database-backed migration test also remains unverified outside CI.
