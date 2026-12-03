## Summary

Briefly describe the changes introduced by this pull request and the problem it solves.

## Changes

- [ ] Backend API / services / database migrations
- [ ] Frontend UI / components / types
- [ ] Playwright E2E tests or CI workflow
- [ ] Documentation / configuration

## Verification

- [ ] `PYTHONPATH=. pytest -v` passes
- [ ] `cd frontend && npm run lint && npx next typegen && npx tsc --noEmit && npm run build` passes
- [ ] `docker compose config --quiet` (base + PostgreSQL override) passes
- [ ] `cd e2e && npx playwright test` passes against Docker stack (if UI/workflow changed)
- [ ] No `.env`, `*.db*`, or temporary audit files are staged

## Screenshots (if UI changed)

Attach before/after screenshots if applicable.
