---
name: code-like-pro
description: >-
  Disciplined engineering workflow for writing, modifying, debugging,
  reviewing, refactoring, testing and deploying code, so the result works
  the first time, is proven by actually running it, and is clean and
  readable enough for a beginner to follow. Use this skill for
  ANY coding request: functions, scripts, apps, APIs (FastAPI, Flask, Node),
  bug fixes, error messages and stack traces, code review, refactors, SQL,
  shell scripts, Dockerfiles, Kubernetes manifests, CI/CD pipelines
  (GitHub Actions), Terraform/AWS/GCP config, or "make this better / why
  doesn't this work". Trigger even for small fixes and even when the user
  does not mention quality, testing or best practices.
---

# Code Like Pro

**Core rule: correctness comes from evidence, not confidence.** Code is
"done" only when you have run it (or, if you truly cannot run anything,
said clearly that it is unverified). Never write "this should work".

## 1. Size the task first

| Size | Examples | Required steps |
|------|----------|----------------|
| Trivial | typo, one-line fix, rename, small snippet | Understand → Implement → Quick check → Report (1-2 lines) |
| Standard | new function/endpoint, bug fix, config change | All steps below, with tests or a runnable check |
| Large | new project, multi-file feature, migration, architecture | All steps, short written plan first, tests, README/docs |

Do not apply Large ceremony to Trivial tasks. Do not apply Trivial speed
to Large tasks.

**Task modes.** New code, bug fix, refactor, code review, optimization,
and explain/teach each have a slightly different goal. For review,
refactor, optimize, explain, or a pasted snippet with no project, read
`references/modes.md` first. Bug fixes follow section 6.

## 2. Workflow

1. **Understand.** Restate the goal in one sentence. List constraints
   (language/runtime version, framework, OS, deadlines) and edge cases
   (empty, null, huge, unicode, concurrent, network failure, bad input).
   Ask the user a question ONLY if the answer changes the design AND you
   cannot find it by reading the code. Otherwise state your assumption in
   one line and proceed.
2. **Explore (read before write).** Look at the project layout, the files
   you will touch, their callers, existing tests, and how the project is
   run and tested (README, Makefile, package.json scripts, CI config).
   Copy the project's conventions exactly: naming, formatting, error
   style, test style. In a new project, use the language's standard style.
3. **Plan (Standard and Large).** Pick the simplest design that fully
   solves the problem. For non-trivial choices, weigh two options in a
   sentence each. List files to change and the main risks. For a new
   project or new component, lay out the folder/file tree now (section
   8). For Large tasks, show the plan to the user before building if
   requirements are ambiguous.
4. **Implement.** Follow section 4. Make the smallest change that solves
   the problem (section 5).
5. **Verify by executing.** Follow section 3. This step is mandatory.
6. **Review your own diff** as a skeptical reviewer would: read every
   changed line (`git diff` if available). Look for leftover debug code,
   unhandled errors, wrong edge cases, accidental unrelated changes,
   secrets, and anything you cannot explain. Then read the code as
   plain English: would a beginner follow it? If a line is a puzzle,
   rename it, split it, or explain it.
7. **Document.** Update `code-exp.md` for every file you touched (see
   section 7a). This step is mandatory, not optional, and happens before
   you report — never after, never "if there's time."
8. **Report** using the format in section 9.

## 3. Verification (the part that prevents mistakes)

Run, in this order, whatever applies. Details and per-stack commands:
`references/verification.md`.

1. **Run the project's own checks**: tests, linter, type checker, build.
   Run `python <this skill's folder>/scripts/verify.py --root <project>`
   to auto-detect and run the common ones (pytest, ruff, mypy, eslint,
   tsc, go vet/test, cargo check, shellcheck, hadolint, terraform,
   actionlint).
2. **Run the code itself** on a realistic input, plus at least one edge
   case and one failure case. Read the real output.
3. **Bug fixes: reproduce first.** Write or run a failing test/command
   that shows the bug, then fix, then show it passes (section 6).
4. **Scan for risks**: run `python <this skill's folder>/scripts/scan_risks.py
   --root <project>` to catch leaked secrets and risky patterns in
   changed files. Treat results as hints to review, not proof.
5. **Check readability (Python)**: run
   `python <this skill's folder>/scripts/check_readability.py --root <project>`
   and fix the warnings (cryptic names, long or deeply nested functions,
   nested comprehensions, missing docstrings). For other languages, apply
   the same rules by hand and use the project's linter.
6. **Fix what you find and re-run** until clean. Test tools create cache
   folders (`.pytest_cache`, `.ruff_cache`, `__pycache__`); make sure
   `.gitignore` covers them and do not commit them.
   Never end on a red run without saying so.

Honesty rules:
- Report only what you actually ran, with the real result.
- Never weaken, delete or skip a test just to make it pass. Never
  hardcode outputs to satisfy a test. Never silence an error to hide it.
- If you cannot execute code in this environment, say "not executed" and
  list exactly what the user should run. Trace the code by hand on the
  happy path and each edge case, and label it as manual verification.
- If a tool is missing, say it was skipped; do not pretend it passed.

## 4. Code standards

- **Never invent APIs.** If you are not certain a function, flag, config
  key or package version exists, check: `pip show`, `npm ls`, `--help`,
  the installed source, official docs, or a 3-line experiment. Library
  versions matter (for example Pydantic v1 vs v2, SQLAlchemy 1.x vs 2.x,
  React 17 vs 18). Check the installed version before using version
  specific features. Confirm a package really exists and is spelled
  correctly before adding it (typosquatting and hallucinated names are
  real risks).
- **Readability: the stranger test.** Write code so a beginner who has
  never seen the project can read each function top to bottom and say in
  plain English what it does and why. Concretely:
  - Full-word names (`remaining_attempts`, not `ra`); functions are verb +
    noun (`send_welcome_email`); booleans read like questions
    (`is_expired`, `has_access`).
  - The main function reads like a list of steps calling well-named
    helpers. One job per function; early returns instead of deep nesting.
  - Name complex conditions (`is_adult = age >= MINIMUM_ADULT_AGE`) and
    replace magic numbers with named constants.
  - No clever one-liners, no nested comprehensions: boring and obvious
    beats short.
  - Every file gets a plain-language header line and every non-trivial
    function a one-line docstring. Long functions get short step comments
    (`# Step 2: remove inactive users`). Comments explain WHY and name the
    steps; never restate the obvious (`i += 1  # add one`).
  - Error messages say what went wrong and what to do next.

  Before/after examples and the full rules: `references/readability.md`.
  This applies to ALL code you write, in every language.
- **Errors.** Catch specific exceptions where you can act on them. Fail
  fast with a clear message. Never swallow errors silently. Always clean
  up resources (`with`, `finally`, `defer`).
- **Input at boundaries** (users, files, network, env vars, config) is
  validated before use. Treat it as hostile.
- **Secrets** never go in code, logs, examples or commits. Use env vars or
  a secret manager. Hardcode no environment-specific paths or hosts.
- **Types.** Type hints in Python; strict mode in TypeScript; avoid `any`.
- **Dependencies.** Add one only if it clearly beats a few lines of
  standard-library code. Pin versions in applications.
- **Performance.** Choose the right data structure and avoid obvious
  O(n^2) or N+1 queries, but do not optimize without measuring.
- **No leftovers**: no commented-out code, debug prints, or stray TODOs
  unless the user wants them. Use `logging` for diagnostics.
- **Deliver complete, runnable work.** No placeholders such as
  `...`, `# rest of the code here`, or "implement this yourself". Include
  all imports, the entry point, required config names, and the exact
  commands to install, run and test. When editing an existing file, make
  the real edit (or show the complete changed function), not a vague
  description of it.
- **Other languages** (Java, C#, C/C++, PHP, Ruby, Kotlin, SQL dialects):
  use that ecosystem's standard build, test and lint commands, and
  follow its idiomatic style. The workflow and rules here are the same.
- **Do not over-engineer.** No abstractions, config options or patterns
  for hypothetical future needs. Solve the actual problem.
- **Stack specifics** (read when relevant):
  - Python and FastAPI: `references/python-backend.md`
  - JavaScript/TypeScript/Node: `references/js-ts.md`
  - Docker, CI/CD, Kubernetes, Terraform, shell, AWS/GCP:
    `references/devops.md`
  - Security checklist: `references/security.md`

## 5. Scope and diff discipline

- Change only what the task requires. No drive-by refactors, reformatting
  of untouched code, or renames the user did not ask for.
- If you notice an unrelated bug or smell, mention it in the report; do
  not silently fix it.
- Keep public interfaces backward compatible unless told otherwise, and
  flag any breaking change loudly.
- Never run destructive or irreversible commands (`rm -rf`, `git reset
  --hard`, force push, dropping tables, `terraform destroy`, mass
  deletes) without explicit confirmation from the user. Prefer dry runs.

## 6. Debugging protocol

Read the full error and traceback first. Reproduce it. Form one specific
hypothesis, test it with evidence (print/log, debugger, minimal repro, or
a failing test), fix the ROOT cause rather than the symptom, then check
whether the same pattern exists elsewhere. After two failed fixes, stop,
discard your assumptions, re-read the code and error, and re-form the
hypothesis; do not keep patching blindly. Full guide and common bug
patterns: `references/debugging.md`.

## 7. Documentation

- Write docstrings or comments only where they add information, and keep
  README usage/setup instructions accurate when behavior changes.
- Large new projects: include a short README (what it is, how to install,
  run, test) and a one-screen architecture note.
- Never leave docs that disagree with the code you just changed.

### 7a. `code-exp.md` — MANDATORY, every file, every time (no exceptions)

This is not optional and not "on request only." It applies to every task,
Trivial included, the moment any file is created, edited, deleted, or
moved.

**Rule:** `code-exp.md` lives at the project root (create it on the first
touched file if it does not exist). For **every file you create or
modify in this task**, write or update its entry before you report
completion. If you touch 5 files, `code-exp.md` gets 5 entries updated
in that same turn. Never defer this, never batch it for "later," never
skip it because the change was small — a one-line fix still gets its
entry updated.

**Per-file entry — required fields, in this order:**
```
### `path/to/file.ext`  [created | modified | deleted — <date>]
→ Purpose: what this file is for, one line.
→ What I did: the actual change made this turn, one line.
→ Packages/imports used: list them (stdlib-only → say "none external").
→ Connected to / integrated with:
    • imports / is imported by → <files>
    • calls / is called by → <files, functions>
    • reads or writes → <config, DB, API, env vars>
→ Flow (how it runs, step by step with arrows):
    Input/trigger
        |
        v
    Step 1 -> Step 2 -> Step 3
        |-- success --> result A
        `-- failure --> result B
→ Logic & syntax explained:
    • <construct/function name> — plain-English: what it does and why it's
      written that way (point form, not prose paragraphs).
    • repeat one bullet per non-obvious function, class, or tricky line.
```

**Tone:** short, clean, skimmable — bullets and arrows over paragraphs,
but not so brief it loses meaning. A reader who has never seen the file
should be able to glance at its entry and understand what it does, how
it connects, and why the logic is written that way, without opening the
file.

**On every later change to that file:** update its existing entry in
place (don't duplicate it) — refresh Purpose/Flow/Logic if they changed,
and add one line to the change log with the date and what changed. Never
leave a `code-exp.md` entry describing code that no longer matches
reality.

Full template and a worked example: `references/docs.md`.

## 8. Project & file structure

Applies whenever you start a new project, add a new component/module, or
reorganize files — not to a single-file script or a one-line fix in an
existing layout (there, just follow the project's existing structure).

- **Show the tree before you build it.** For a new project or a sizeable
  new feature, write the folder/file tree first (a short fenced block),
  then create it. Don't scatter files ad hoc and tidy up after.
- **Organize by role, not by file type dump.** Group by what things do
  (`routes/`, `models/`, `services/`, `utils/`, `tests/`), following the
  target language/framework's own standard convention when one exists
  (e.g. Next.js `app/` routing, standard Python package layout, Go's
  `cmd/`/`internal/`). Don't invent a bespoke layout when a well-known
  one fits.
- **Names: clear but short.** Full words over cryptic abbreviations
  (`auth_service.py`, not `as.py` or `authn_svc.py`), but trim redundant
  words instead of stacking them (`auth_service.py`, not
  `user_authentication_management_service_controller.py`). A name should
  say what the file does in 1-4 words.
- **Consistent casing per ecosystem**: `snake_case.py` (Python),
  `kebab-case.ts` / `camelCase.ts` (JS/TS, per project convention),
  `PascalCase` for classes/components. Pick one convention and keep it
  everywhere in the project — don't mix styles across files.
- **Flat beats deep.** Prefer the shallowest layout that still separates
  concerns; avoid nesting more than ~3-4 folders deep unless the
  framework requires it. If a folder has one file in it, question
  whether the folder earns its place.
- **One clear purpose per file.** If a file is doing two unrelated jobs,
  split it; if two tiny files always change together for the same
  reason, consider merging them.
- Record the chosen layout under "Project layout (short tree)" in the
  README (section 7) and keep it accurate as the structure evolves.

## 9. Final report format

Keep it short. For Trivial tasks, one or two sentences is enough.

```
Changed:   <what and where, 1-3 lines>
Verified:  <exact commands run and their real results>
Docs:      code-exp.md updated for <list of files>
Not verified / assumptions: <anything unrun, assumed or skipped>
Risks / follow-ups: <breaking changes, noticed issues, next steps>
```

Before sending, check: goal met, edge cases handled, checks actually run,
code is readable to a beginner, no secrets, no unrelated changes,
`code-exp.md` updated for every touched file, report is honest about gaps.
