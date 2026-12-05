# Python and FastAPI Guide

## Python essentials
- Type hints on all function signatures; `from __future__ import annotations`
  only if the project does.
- `pathlib.Path` over `os.path`; f-strings; `dataclasses` or Pydantic for
  structured data.
- `logging`, not `print`, for diagnostics. Configure once at startup.
- `with` for files, locks, connections. Always pass `encoding="utf-8"` to
  `open()` for text.
- `subprocess.run([...], check=True, capture_output=True, text=True,
  timeout=N)`. Never `shell=True` with user input.
- Time: `datetime.now(timezone.utc)`; avoid naive datetimes and
  `utcnow()`.
- Money: `Decimal` or integer cents, never float.
- Never use mutable default args; use `None` then create inside.
- Catch specific exceptions; re-raise with `raise ... from err` to keep
  the cause.
- Use `secrets` for tokens, `hashlib`/bcrypt/argon2 appropriately.
- Pin dependencies (`requirements.txt` with versions, or `pyproject` +
  lockfile). Use a virtualenv.
- Check the installed version before using version-specific APIs
  (`pip show <pkg>`).

## Async pitfalls
- Never call blocking code (requests, time.sleep, heavy CPU, sync DB
  drivers) inside `async def`; use async libraries, `asyncio.to_thread`,
  or a plain `def`.
- Always `await` coroutines; keep references to tasks from
  `asyncio.create_task`; use `asyncio.gather` with care for exceptions.
- Add timeouts (`asyncio.timeout` / `wait_for`) around external calls.

## FastAPI checklist
- Request and response bodies are Pydantic models; set `response_model`
  so internal fields (password hashes) never leak.
- Check Pydantic version: v2 uses `model_validate`, `model_dump`,
  `field_validator`; v1 uses `parse_obj`, `dict()`, `validator`.
- Use dependency injection (`Depends`) for DB sessions, auth, settings.
  One session per request, always closed.
- Use `lifespan` for startup/shutdown (the `on_event` hooks are
  deprecated).
- Return correct status codes (201 create, 204 no content, 400/422
  validation, 401 unauthenticated, 403 forbidden, 404 not found,
  409 conflict). Raise `HTTPException` with a useful `detail`.
- Settings from environment via `pydantic-settings`; no hardcoded secrets.
- CORS with explicit origins; auth on every protected route.
- Pagination and limits on list endpoints.
- `def` endpoints run in a threadpool; `async def` endpoints must not
  block the event loop.
- Test with `TestClient` (or `httpx.AsyncClient`); override dependencies
  for test DB/auth. Hit at least: success, validation error, auth failure,
  not found.
- Run locally: `uvicorn app.main:app --reload` and test with `curl` or
  the built-in `/docs`.

## Database
- Parameterized queries or ORM; migrations with Alembic.
- Index columns used in filters/joins; avoid N+1 (eager load / batch).
- Wrap multi-step writes in a transaction; handle rollback.

## Project layout (new projects)
```
project/
  app/ (or src/pkg/)   code
  tests/               tests
  pyproject.toml       deps, tool config (ruff, mypy, pytest)
  README.md            install, run, test
  .env.example         names only, no real secrets
  .gitignore
```
