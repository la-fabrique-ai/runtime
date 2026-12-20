# T-92 — the clearStaleLocks guard tests under load

Tests: `tests/api-missions.test.ts`, "a read by forge running while the guard looks…" and "a young git still there at the last look…". Code: `clearStaleLocks`, `host/src/container-api/missions.ts` (not changed).

## Replaying under load

Load: 14 busy loops (`sh -c 'while :; do :; done'`) on 7 CPUs, then the two tests alone with
`node --test --test-name-pattern="a read by forge running|a young git still" tests/api-missions.test.ts`.

| Shape | Runs | Failures |
| --- | --- | --- |
| two tests, one process at a time, 14 busy loops | 20 | 0 |
| whole file, one process at a time, 14 busy loops | 6 | 0 |
| whole file, 3 times, 14 busy loops, with a probe that flags any fake `exec` call made after the test's `ctx` was replaced | 3 | 0 (no stray call) |
| two tests, 8 processes in parallel x 7 rounds, 14 busy loops | 56 | 0 |

The failure seen by the QA of T-65 was not reproduced.

## What still depends on real time in the two tests' path

- `host/src/container-api/missions.ts` (`await new Promise((res) => setTimeout(res, look.everyMs))` in `clearStaleLocks`): a real sleep of `QUICK.everyMs` = 1 ms between looks. It only delays; neither the number of looks nor the outcome depends on how long it takes.
- `Date.now()` in `clearStaleLocks` (`started`, `until`, `byTime`): frozen by `withFrozenClock` (`tests/api-missions.test.ts`, T-69), so the time cut (`until` = `started` + 6 ms) cannot fire; the number of looks decides.
- The fake `ctx.exec` of `setup()` (`tests/api-missions.test.ts`, the `comm=` branch) has no timer; `instanceCall` (`host/src/services/incus/incus.ts`) adds none. The `ps` answers come from `psQueue` then `processes`, in call order, so the order of the `ps` calls is the order of the looks.

Nothing else in the path reads the clock or sleeps. Other tests of the same file use real time (not changed here): `until()` polling and `setTimeout` waits (`tests/api-missions.test.ts` around lines 355, 366, 428, 442, 445, 869), and the time-bound test of the guard, which replaces `Date.now` with a counter instead of freezing it.

## Result

No test or code change: no remaining dependence on real time that can change the outcome was found.
