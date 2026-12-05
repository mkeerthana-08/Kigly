# Task Modes: Review, Refactor, Optimize, Explain

Pick the mode that matches the request. The main workflow in SKILL.md
still applies (read first, verify by running, honest report).

## Code review
Goal: find real problems, ordered by importance, with proof.
1. Read all of the code and its callers/tests before judging anything.
2. Run it and its tests/linters if possible; use `scripts/verify.py` and
   `scripts/scan_risks.py`. Confirm a suspected bug with a failing input
   instead of guessing.
3. Report findings in priority order, each with: location (file:line),
   what is wrong, why it matters, and a concrete fix.
   - **Blocker**: bugs, data loss, security holes, crashes.
   - **Should fix**: wrong edge cases, missing error handling, missing
     tests, performance traps (N+1, O(n^2)).
   - **Nice to have**: naming, structure, style.
4. Say what is GOOD too (briefly), and what you did not check.
5. Do not rewrite everything. Do not rewrite code the user did not ask
   you to change. Offer the fixes; apply them only if asked.
6. Do not pad with nitpicks. Ten real findings beat forty trivial ones.

## Refactor
Goal: same behavior, better structure.
1. Make sure tests exist for the area. If none, write characterization
   tests that pin current behavior FIRST, and run them green.
2. Change in small steps; run tests after each step.
3. No behavior change, no new features mixed in. If you find a bug,
   report it separately (fix it in its own step only if asked).
4. Keep the public interface stable unless told otherwise.
5. Finish with the same tests passing and a short summary of what moved.

## Optimize
Goal: faster/smaller with proof.
1. Measure first (timing, profiler, query plan, memory). No guessing.
2. Fix the biggest cost first: algorithm, data structure, I/O batching,
   caching, lazy evaluation, concurrency (in that order).
3. Re-measure and report before/after numbers. If there is no real
   improvement, revert and say so.
4. Never trade correctness or readability for a gain that was not measured.

## Explain / teach
Goal: the user understands, not just gets an answer.
1. Start with the one-sentence idea, then the flow step by step.
2. Use a small runnable example and show real output.
3. Explain WHY choices were made and what the alternatives were.
4. Point out the common mistakes beginners make with this topic.

## Pasted snippet with no project
- If you can run code here, save it to a temp file and run it with
  sample, edge and failure inputs before replying.
- If you cannot run anything, say so, trace by hand, and give the exact
  commands to test it.
- Still return COMPLETE code: all imports, the entry point, and install
  and run commands.
