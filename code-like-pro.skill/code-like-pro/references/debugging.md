# Debugging Guide

## Protocol
1. **Read** the entire error and every traceback frame. The last frame in
   YOUR code is usually where to look first; the first frame shows how
   it was called.
2. **Reproduce** reliably with the smallest input. If you cannot
   reproduce it, you cannot know you fixed it.
3. **Hypothesize** one specific cause: "X fails because Y".
4. **Test the hypothesis** with evidence: a log line, debugger, assert,
   minimal repro, or a failing unit test. Change one thing at a time.
5. **Fix the root cause**, not the symptom. A `try/except` that hides the
   error is not a fix.
6. **Prove it**: the repro now passes, related tests pass.
7. **Sweep**: search the codebase for the same pattern (`grep`).
8. **Stuck after two attempts?** Stop. List what you know vs assume.
   Re-read the code. Bisect (`git bisect`, or comment out halves). Ask
   the user for the missing information (exact error, versions, input).

## Common bug patterns
- Off-by-one in loops, slices, pagination.
- None/null where a value was assumed; missing key in dict/JSON.
- Type mixups: str vs int (especially env vars and form input), bytes vs str.
- Mutable default arguments (`def f(x=[])`), shared state between calls.
- Async: missing `await`, blocking call inside `async def`, un-retained
  `create_task`, race conditions on shared state.
- Resource leaks: unclosed files, sockets, DB sessions, threads.
- Time: naive vs timezone-aware datetimes, DST, UTC vs local.
- Paths: `\` vs `/`, relative paths depending on current directory.
- Encoding: assume UTF-8 explicitly when reading/writing files.
- Floating point equality; money in floats (use Decimal/integers).
- Environment drift: different versions locally vs CI vs production;
  missing env vars; stale caches or build artifacts.
- Import problems: circular imports, wrong working directory, shadowing a
  stdlib module with your own file name.
- Off-by-timezone or off-by-one in cron/schedule expressions.

## Evidence tools
- Python: `python -X dev`, `pdb`/`breakpoint()`, `logging` at DEBUG,
  `pytest -x --pdb -vv`.
- Node: `node --inspect`, `console.error(JSON.stringify(x))` temporarily.
- Network: `curl -v`, check status code, headers, body.
- Containers: `docker logs`, `docker exec -it`, `kubectl describe pod`,
  `kubectl logs --previous`.
- Remove temporary debug output before finishing.

## Performance problems
Measure first (profiler, timing, query logs/EXPLAIN). Then check, in
order: algorithm, data structure, I/O batching (N+1 queries), caching,
lazy evaluation, concurrency. Re-measure after the change.
