# Security checklist

Complete this checklist for each change and include the relevant checks in the pull request.

## Required review questions

- [ ] Tests added for the change?
- [ ] Tenant isolation checked, including workspace-scoped reads, writes, and ownership checks?
- [ ] Input validated with the appropriate schema?
- [ ] Secrets handled safely: encrypted at rest and masked in API responses?
- [ ] New dependency justified?

## Implementation checks

- [ ] Routes authenticate and authorize requests, validate inputs, scope data by workspace, and return consistent errors without stack traces.
- [ ] User-supplied URLs are accessed only through the central `safeFetch` module (Prompt A3); no direct `fetch` or `axios` call uses user input.
- [ ] Logs exclude secrets, tokens, authorization headers, webhook URLs, and full response bodies.
- [ ] Browser sessions use HttpOnly, SameSite cookies; JWTs are not persisted in browser storage.
- [ ] Static frontend responses receive a restrictive Content-Security-Policy and browser security headers.
- [ ] Email recipient and subject values reject CR/LF; user-authored text is rendered as escaped/plain text.
- [ ] Production code does not execute Prisma raw-query APIs.
- [ ] CI runs dependency audit and secret scanning; coverage and mutation reports are retained.
- [ ] Authorization uses only the `OWNER` and `MEMBER` roles.
- [ ] Status-page changes preserve the one-status-page-per-client limit.
- [ ] No unrequested feature flags or settings were added.
