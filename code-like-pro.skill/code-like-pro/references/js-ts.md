# JavaScript / TypeScript / Node Guide

- `const` by default, `let` when needed, never `var`. Use `===`.
- `async/await` with `try/catch`; never leave a promise un-awaited or
  without error handling. Use `Promise.all` for independent work, not
  `await` inside a loop when order is irrelevant.
- TypeScript: `strict: true`; avoid `any` (use `unknown` and narrow);
  validate external data at the boundary (zod or similar) since types
  disappear at runtime.
- Optional chaining `?.` and nullish `??` (note `||` treats 0 and "" as
  missing).
- Check the Node version and the module system (ESM vs CommonJS) before
  writing imports; check framework versions (React 17 vs 18, Next
  pages vs app router, Express 4 vs 5).
- Do not mutate props/state in React; keep effects' dependency arrays
  correct; clean up subscriptions and timers.
- Node servers: validate input, set body size limits, handle errors in a
  central middleware, graceful shutdown on SIGTERM, no secrets in code.
- Dependencies: commit the lockfile, use `npm ci` in CI, run
  `npm audit`, avoid packages for trivial tasks.
- Verify: `npm test`, `npx eslint .`, `npx tsc --noEmit`,
  `npm run build`; run the app and exercise it.
