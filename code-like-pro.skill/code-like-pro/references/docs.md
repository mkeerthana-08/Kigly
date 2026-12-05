# Documentation Guide

Default for READMEs/docstrings: keep small and accurate, write more only
when asked or the project is large and new. `code-exp.md` is the one
exception — it is always mandatory (see SKILL.md section 7a).

## When to write what
| Situation | Do |
|-----------|----|
| Any file created, edited, deleted or moved | Update that file's `code-exp.md` entry — always, no exceptions |
| New feature | Docstrings for public functions; README usage update |
| New project | README (what, install, run, test, config) + short architecture note |

Rules: explain WHY and how to use, not line-by-line WHAT (except inside
`code-exp.md`, which does go file-by-file on purpose). Never leave docs
contradicting the code. Examples in docs must actually run.

## README skeleton
```
# Name
One sentence: what it does and for whom.
## Setup       (exact commands)
## Run         (exact commands)
## Test        (exact commands)
## Configuration (env vars, names only)
## Project layout (short tree)
```

## `code-exp.md` — mandatory, full template

One file at the project root. One section per file in the project (not
just files touched today — but you only have to *write* a section the
first time you touch that file, and *update* it every time after).
Short, clean, scannable: bullets and arrows, not paragraphs.

```markdown
# Code Explanation — <Project Name>

Last updated: <date>

## Project overview
<2-4 plain sentences: what this project does, who/what uses it>

## How the whole thing flows (big picture)
    Entry point / trigger
        |
        v
    Component A  -->  Component B  -->  Component C
        |
        |-- success --> result
        `-- failure --> error path

## Files

### `path/to/file.py`  [created | modified — <date>]
→ Purpose: one line, what this file is for.
→ What I did: the change made this turn, one line.
→ Packages/imports used:
    • <package> — why it's used here
    • (say "none external — stdlib only" if nothing was added)
→ Connected to / integrated with:
    • imports / is imported by → `other_file.py`
    • calls / is called by → `function_name()` in `other_file.py`
    • reads or writes → <DB table, config key, env var, API endpoint>
→ Flow (step by step):
    Input
        |
        v
    Step 1 -> Step 2 -> Step 3
        |-- ok    --> returns X
        `-- error --> raises/logs Y
→ Logic & syntax explained (point form, one bullet per non-obvious bit):
    • `function_name()` — what it does, why written this way
    • `tricky_line_or_pattern` — what it means in plain English
    • any decorator, context manager, comprehension, regex, etc. that
      isn't obvious at a glance gets its own bullet

### `path/to/next_file.py`  [...]
(same structure, repeated per file)

## Change log
| Date | File(s) | What changed | Why |
|------|---------|---------------|-----|
| <date> | `file.py` | <short> | <short> |
```

### Worked example (short, for calibration)

```markdown
### `app/auth/login.py`  [modified — 2026-11-30]
→ Purpose: handles the login endpoint and session creation.
→ What I did: added rate-limiting after 5 failed attempts.
→ Packages/imports used:
    • fastapi — routes the HTTP request
    • passlib — verifies the hashed password
    • none else external
→ Connected to / integrated with:
    • imports → `app/db/users.py` (get_user_by_email)
    • is called by → `app/main.py` (router include)
    • writes → `login_attempts` table
→ Flow:
    POST /login
        |
        v
    Look up user -> Check password -> Check attempt count
        |-- ok (<5 attempts) --> issue session token
        `-- too many attempts  --> 429 "Too many attempts, try again later"
→ Logic & syntax explained:
    • `@router.post("/login")` — FastAPI decorator, registers this
      function to handle POST requests to /login
    • `if attempts >= MAX_ATTEMPTS:` — named constant instead of magic
      number 5, so the limit is easy to find and change
    • `with db.session() as s:` — context manager, guarantees the DB
      connection closes even if an error happens mid-function
```

Quality test: someone without a programming background can read a file's
`code-exp.md` section and say what it does, how it connects to the rest
of the project, and roughly why the logic is written the way it is —
without opening the actual file.

## Commit messages and PR notes
- Subject: imperative, under about 70 characters ("Fix off-by-one in pagination").
- Body: why the change was needed, what approach was taken, how it was
  tested, any risks.
