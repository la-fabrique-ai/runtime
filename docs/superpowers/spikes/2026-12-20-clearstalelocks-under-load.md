# T-92 — the clearStaleLocks guard tests under load

Tests: `tests/api-missions.test.ts`, "a read by forge running while the guard looks…" and "a young git still there at the last look…". Code: `clearStaleLocks`, `host/src/container-api/missions.ts` (critical file; changed by this stack, see "What the stack changes").

## Replaying under load

Load: 14 busy loops (`sh -c 'while :; do :; done'`) on 7 CPUs, then the two tests alone with
`node --test --test-name-pattern="a read by forge running|a young git still" tests/api-missions.test.ts`.

| Shape | Runs | Failures |
| --- | --- | --- |
| two tests, one process at a time, 14 busy loops | 20 | 0 |
| whole file, one process at a time, 14 busy loops | 6 | 0 |
| whole file, 3 times, 14 busy loops, with a probe that flags any fake `exec` call made after the test's `ctx` was replaced | 3 | 0 (no stray call) |
| two tests, 8 processes in parallel x 7 rounds, 14 busy loops | 56 | 0 |

The first three rows were measured on the code before the stack's fix (c91863fe and earlier). The 56-run row was measured after 5241f2a8 (the injected pause and the own-`ctx` fake `exec`): measured on `efc90438` with `timeout 300 node --test --test-name-pattern="a read by forge running|a young git still" tests/api-missions.test.ts </dev/null`, 8 at a time, 7 rounds; the full launcher script and the result (`runs: 56  exit0: 56`) are in "The 56-run proof" below.

The failure seen by the QA of T-65 was not reproduced.

## What the stack changes

- `host/src/container-api/missions.ts` (critical file): the `look` bound of `clearStaleLocks` takes an optional `pause?: (ms: number) => Promise<void>`. It is used where the real `setTimeout` slept between two looks (around line 1361); without it the production code keeps its `setTimeout`, so production behaviour is unchanged. The tests pass `noPause` through `QUICK` (`tests/api-missions.test.ts`), so the sleep is no longer in their path.
- `tests/api-missions.test.ts`, `setup()`: the fake `exec` is bound to its own `ctx` (`own`) and to the `ps` queue, `processes` and removed-locks state taken at that call (`myPs`, `myProcesses`, `myLocks`), instead of the module's `ctx`, `psQueue` and `processes`. A task left by an earlier test can no longer push calls into, or shift answers from, the next test's state.
- Rules 1 and 3 keep their assertions: no lock is removed under a git that was seen (rule 1), and the number of looks is still counted (rule 3, `psCalls`). Only what the guard waits on changed, not what the tests check.

## What still depends on real time

- `Date.now()` in `clearStaleLocks` (`started`, `until`, `byTime`): frozen by `withFrozenClock` (`tests/api-missions.test.ts`, T-69), so the time cut (`until` = `started` + 6 ms) cannot fire; the number of looks decides.
- The real sleep between two looks is no longer in the path of the two tests: `QUICK.pause` returns at once. `look.everyMs` stays in `QUICK` (1 ms) but nothing waits for it.
- The fake `exec` has no timer; `instanceCall` (`host/src/services/incus/incus.ts`) adds none. The `ps` answers come from the test's own queue then its `processes`, in call order, so the order of the `ps` calls is the order of the looks.

Other tests of the same file use real time (not changed here): `until()` polling and `setTimeout` waits (`tests/api-missions.test.ts` around lines 355, 366, 428, 442, 445, 869), and the time-bound test of the guard, which replaces `Date.now` with a counter instead of freezing it.

## Result

The failure is still not reproduced. The stack removes the two dependencies that could still change the outcome under load, the real sleep between looks and the state shared through the module-level `ctx`, `psQueue` and `processes`, and it proves the two tests under load: 56 runs (8 processes in parallel x 7 rounds, 14 busy loops on 7 CPUs), 56 exits 0, each run 2 passed 0 failed.

## The 56-run proof

Measured on `efc90438` (HEAD of `agent/T-92.2`), which is 5241f2a8 plus two documentation commits and the comment fix of the injected pause (e4e5126d, `tests/api-missions.test.ts`); no code under test changed after 5241f2a8. The launcher command of the first 56-run series was not kept in the T-92.2 report, so the series was run again with the script below, on 7 CPUs: 14 busy loops, then 7 rounds of 8 parallel `node --test` processes, a `wait` between rounds, one exit code per run.

```sh
#!/bin/bash
cd /workspace/runtime
out=$(mktemp -d); pids=
for i in $(seq 14); do sh -c 'while :; do :; done' & pids="$pids $!"; done
for round in $(seq 7); do
  for p in $(seq 8); do
    ( timeout 300 node --test --test-name-pattern="a read by forge running|a young git still" tests/api-missions.test.ts </dev/null >"$out/$round-$p.log" 2>&1; echo $? >"$out/$round-$p.rc" ) &
  done
  wait $(jobs -p | grep -v -w -E "$(echo $pids | tr ' ' '|')")   # the 8 runs of the round, not the busy loops
done
kill $pids
echo "runs: $(ls $out/*.rc | wc -l)  exit0: $(cat $out/*.rc | grep -cx 0)"
```

Result: `runs: 56  exit0: 56`.
