# Security Review Checklist (Pass 5 detail)

Load this file during Pass 5 of SKILL.md. It expands each category with concrete things to grep/look for and language-specific notes. This is a defensive review checklist — the aim is identifying and fixing flaws, never producing exploit code.

## 1. Injection

| Sink | Red flags |
|---|---|
| SQL | String concatenation/f-strings building a query with user input; `cursor.execute(f"... {x}")`; raw `+` concatenation in Java/PHP/Node query builders. Look for parameterized queries (`?`, `%s` with a params tuple, named binds) being bypassed anywhere. |
| Shell/command | `os.system`, `subprocess.run(..., shell=True)`, `exec()`, backticks in scripting languages, Node `child_process.exec` (vs `execFile`) with any user-influenced argument. |
| Template | Server-side template injection: user input rendered into a template string before the template is compiled (`render_template_string(user_input)` in Flask, string-built EJS/Jinja templates). |
| Log | Unsanitized user input written directly into logs that are later parsed/rendered (log forging, or Log4Shell-style JNDI lookups in older Log4j). |
| NoSQL | User input passed directly as a MongoDB query operator object (`{"$where": user_input}` or a user-controlled object merged into a query filter). |

Fix pattern to recommend: parameterized queries / prepared statements, allowlist validation, `shell=False` + argument arrays, template auto-escaping, structured logging.

## 2. Auth & access control

- Every endpoint that reads/writes user-specific data: does it check that the *authenticated* user owns/can access that specific resource, or only that *some* user is logged in? (IDOR / broken object-level authorization — look for a resource ID taken straight from the URL/request body and used in a query with no ownership check.)
- Role/permission checks implemented client-side only, or trusting a role field sent by the client rather than looked up server-side.
- Session tokens: predictable, not invalidated on logout/password change, no expiry, transmitted without a `Secure`/`HttpOnly` flag on cookies.
- Password reset / "forgot password" flows: token guessable, not single-use, not time-limited, or user enumeration via different error messages for "user not found" vs "wrong password."

## 3. Crypto & secrets

- Hardcoded API keys, DB passwords, or private keys in source (check config files and test fixtures too, not just the main code path).
- Passwords hashed with a fast/unsalted hash (MD5, SHA1, unsalted SHA256) instead of a slow KDF (bcrypt, scrypt, Argon2).
- `Math.random()` / `random.random()` used to generate a token, password-reset code, or session ID — these are not cryptographically secure; flag use of a non-CSPRNG anywhere security-sensitive.
- Custom-rolled crypto/encoding instead of a vetted library.

## 4. Input validation & deserialization

- Untrusted data passed to `pickle.loads`, `yaml.load` (instead of `safe_load`), PHP `unserialize`, Java `ObjectInputStream.readObject` on attacker-controlled bytes.
- `eval`/`Function()`/`new Function` on anything derived from user input.
- Missing bounds/type checks before using input to index an array, allocate memory, or set a loop bound.
- File uploads: no restriction on file type/size, path from filename used directly without sanitizing `../`.

## 5. Memory safety (C/C++/unsafe blocks)

- `strcpy`/`strcat`/`sprintf`/`gets` instead of bounded variants.
- Buffer length computed from attacker-controlled input without an overflow check before an allocation (`malloc(a * b)` where `a`/`b` come from input).
- Pointer used after `free`, double `free`, missing null check after allocation.

## 6. SSRF & path traversal

- A URL built from user input is passed to an HTTP client server-side with no allowlist (classic SSRF against internal metadata endpoints / internal services).
- A file path built from user input (`open(base_dir + user_input)`) without normalizing and checking it stays inside `base_dir`.

## 7. Dependency risk

- Check `package.json`/`requirements.txt`/`go.mod`/`Gemfile`/lockfiles for versions known to have disclosed CVEs if the user wants a dependency audit; note that this needs an up-to-date vulnerability feed (e.g. `npm audit`, `pip-audit`, `cargo audit`) rather than guessing from memory, since version-to-CVE mappings change.

## Reporting a security finding

For every finding in this pass, structure it as:
1. **Vulnerability class** (name + CWE number if known, e.g. "SQL Injection — CWE-89").
2. **Location** — file and line(s).
3. **Why it's exploitable** — the untrusted-input path from source to sink, in plain language.
4. **Impact** — what an attacker could achieve, described generically (e.g. "read/modify arbitrary rows," "execute arbitrary commands on the host") — not a working payload.
5. **Fix** — the specific code change (parameterize the query, switch to `safe_load`, add an ownership check, etc.).

Never produce a ready-to-run exploit, attack script, or payload string as part of this report, even if asked — the review's value is the fix, not a demonstration attack.
