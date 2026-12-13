# Copilot instructions

## Test-driven development

- TDD always: write failing tests first, run them and show them failing, write the minimum code to pass, then refactor.
- Never edit an existing test just to make it pass. Change a test only when the requirement changed, and say so.

## Reuse and scope

- Search the repository before writing code. If something exists, extend it and write tests for its current behaviour before changing it.
- Never delete, rename, or rewrite code unrelated to the task. If something should be removed, ask me.
- Keep it simple: two roles only (`OWNER`, `MEMBER`), one status page per client, and no feature flags or settings that were not asked for.

## Architecture

- Put business logic in pure functions, keep route handlers thin, and use dependency injection for network, clock, Redis, and Prisma dependencies.
- Every route must authenticate, authorize, validate input with a schema, scope data by workspace, and return consistent errors without stack traces.

## Security

- Every outbound request to a user-supplied URL must go through the central `safeFetch` module (Prompt A3). Never call `fetch` or `axios` directly on user input.
- Never log secrets, tokens, authorization headers, webhook URLs, or full response bodies.
- Encrypt secrets at rest and mask them in API responses.

## Change hygiene

- Each change adds tests, updates docs, and keeps commits small.
