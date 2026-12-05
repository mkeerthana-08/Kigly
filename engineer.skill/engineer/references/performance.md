# Part G: Performance and footprint

Sections: G.1 Set a target | G.2 Measure properly | G.3 Profile | G.4 Where the wins are, in order | G.5 The price of an optimization | G.6 Tail latency and load testing | G.7 Footprint | G.8 Stop rule | G.9 Back-of-envelope numbers

Order: correct, then clear, then measured, then optimized.

## G.1 Set a target
State it with load and percentile: "p95 under 200 ms at 500 rps on 2 vCPUs", "nightly load under 30 minutes for 50M rows", "peak memory under 512 MB". Derive from user need or SLO. Without a target you cannot tell when to stop.

## G.2 Measure properly
Representative data and workload. Baseline first, keep "before" numbers and conditions. Warm up, take many samples, report p50/p95/p99/max and spread, not only the mean. Control the environment and record hardware, OS, runtime, input sizes. Avoid microbenchmark traps (dead-code elimination, constant folding, cache and JIT effects); use hyperfine, pytest-benchmark, Criterion, JMH, BenchmarkDotNet, `testing.B`. Compare statistically when differences are small. Check correctness first: a faster wrong answer is a regression.

## G.3 Profile
Optimize what the profiler shows (Amdahl's law: 2x on a 5% part gains 2.5%; on a 50% part gains 25%). CPU: sampling profilers and flame graphs (py-spy, perf, async-profiler, pprof). Memory: heap and allocation profilers. I/O: strace, round-trip counts. Locks: contention profilers, thread dumps. Database: `EXPLAIN ANALYZE`, slow-query logs. Distributed: traces. Locate the bottleneck first with USE (resources) and RED (services).

## G.4 Where the wins are, in order
(1) **Algorithms and data structures** at the actual n. (2) **I/O and round trips:** remove N+1, batch, pool connections, stream, read only needed columns, push filtering down. (3) **Memory and allocation:** bounded streaming, buffer reuse, fewer copies, watch unbounded caches and leaks. (4) **Concurrency:** async or threads for I/O-bound, processes or native code for CPU-bound, bounded. (5) **Caching** only with invalidation strategy, staleness tolerance, size bound, stampede protection; never the source of truth. (6) **Precomputation and indexing** justified by query plans. (7) **Runtime/compiler tuning** last, on proven hot spots. (8) **Scale out or up** when cheaper than optimizing, after confirming the bottleneck scales that way.

## G.5 The price of an optimization
Caches add invalidation bugs, denormalization adds write complexity, concurrency adds races, native code adds portability work. Confirm the gain is worth it against the target; keep it behind tests with the justifying benchmark checked in; comment why (link the measurement); check no other path regressed.

## G.6 Tail latency and load testing
Users feel p99 and p99.9 (queueing, GC pauses, contention, cold caches, retries, slow dependencies). Remedies: bounded queues, timeouts, hedged idempotent reads, isolating slow paths. Load test realistically: ramp to find the knee, soak for leaks, spike for recovery, with an **open-model** generator (k6 arrival-rate, wrk2, Gatling, Locust configured accordingly) to avoid coordinated omission. Production-like environment; performance budgets in CI above noise level.

## G.7 Footprint
Compact is a quality attribute: minimal dependencies, no framework for a few lines of logic, no dead code or stale flags, fast startup (lazy-load, no import-time work), small artifacts (multi-stage builds, slim or distroless bases, stripped symbols, pruned dev dependencies), bounded idle and peak memory, streaming and compact formats for large data.

## G.8 Stop rule
Stop when the target is met with margin. Report before and after with percentiles and load, profiler evidence, complexity accepted, and what you deliberately left alone.

## G.9 Back-of-envelope numbers (orders of magnitude; measure your own hardware)
| Operation | Rough cost |
|---|---|
| CPU cycle / L1 cache hit | ~0.3-1 ns |
| Main memory read | ~100 ns |
| Mutex lock/unlock (uncontended) | ~20-50 ns |
| Compress 1 KB | ~2-10 us |
| NVMe SSD random read | ~20-100 us |
| Round trip within a datacenter / zone | ~0.2-1 ms |
| Cross-zone round trip | ~1-2 ms |
| Spinning disk seek | ~5-10 ms |
| Cross-continent round trip | ~70-150 ms |
Use them to sanity-check a design before measuring: a request that makes 50 sequential cross-zone calls costs 50-100 ms before any work; an N+1 over a 1 ms network at N=1000 costs a second; 1 M rows of 1 KB is 1 GB, which fits in memory. Useful ratios: memory is ~1000x faster than SSD, SSD ~100x faster than a cross-region call; sequential beats random by 10-1000x on most media; and a single machine plus a good index handles far more than people assume (tens of thousands of simple requests per second), so prove the need before distributing.
