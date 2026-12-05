# Security Checklist

Run through the items relevant to the code you wrote. Fix before delivery.

## Input and injection
- SQL: parameterized queries only; never f-string/concatenate user input.
- Shell: `subprocess.run([...], check=True, timeout=...)` with a list; never
  `shell=True` with user data. Same idea for `os.system`, backticks.
- HTML/JS: escape output via the framework; avoid `innerHTML`,
  `dangerouslySetInnerHTML`, `eval`.
- Paths: resolve and verify inside an allowed base directory; reject `..`.
- Deserialization: no `pickle`/`yaml.load` (use `safe_load`) on untrusted data.
- Validate type, length, range, and format of every external input
  server-side. Client-side validation is not security.
- Limit sizes: request bodies, uploads, regex input, recursion depth.

## Authentication and authorization
- Check authorization on EVERY protected route/object (not just the UI).
- Prevent IDOR: confirm the current user owns the resource ID requested.
- Hash passwords with bcrypt/argon2/scrypt. Never roll your own crypto.
- Use `secrets` (Python) / `crypto.randomBytes` for tokens, not `random`.
- Short-lived tokens; validate JWT signature, expiry and audience.
- Rate-limit login and expensive endpoints.

## Secrets and data
- No secrets in code, logs, error messages, URLs, Docker layers or git.
- Load from env vars or a secret manager; provide `.env.example` only.
- If a secret was committed, treat it as leaked: rotate it.
- Do not log passwords, tokens, full card numbers or personal data.
- Encrypt in transit (TLS) and encrypt sensitive data at rest.

## Web and APIs
- CORS: explicit origins, not `*` with credentials.
- Cookies: `HttpOnly`, `Secure`, `SameSite`. CSRF protection for
  cookie-based sessions.
- Security headers (CSP, HSTS, X-Content-Type-Options) where applicable.
- Do not leak stack traces or internal details to clients.
- Never disable TLS verification (`verify=False`) outside throwaway tests.

## Dependencies and supply chain
- Verify packages exist and names are exact. Prefer well-maintained ones.
- Pin versions; commit lockfiles; run `pip-audit` / `npm audit` when able.
- Pin CI actions and container base images (tag or digest).

## Infrastructure
- Least privilege IAM; no wildcard `*` actions/resources without reason.
- Containers run as non-root; drop capabilities; read-only filesystem if possible.
- No public buckets/databases by default. Restrict security groups.

## Resource safety
- Timeouts on every network call. Bounded retries with backoff.
- No unbounded loops, queues, caches or memory growth from user input.
