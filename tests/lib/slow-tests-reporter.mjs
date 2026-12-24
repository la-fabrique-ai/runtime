// A node:test reporter that writes the tests at or above a duration, one line each:
//   <file>\t<test name>\t<duration in ms>
// It writes only to its destination (--test-reporter-destination), never to the
// screen: tests/lib/run-node-tests.sh always adds it next to the usual reporter, and
// reads the file back for the slow-test list and for the duration budget. The lowest
// bar to keep a test is FORGE_SLOW_TESTS_MS (the list) or FORGE_TEST_BUDGET_MS (the
// budget), whichever is set and lower; the wrapper then picks each use's own bar.
// A suite is not a test: its duration is the sum of its tests', which it would repeat.
import { relative } from "node:path";

const bars = [process.env.FORGE_SLOW_TESTS_MS, process.env.FORGE_TEST_BUDGET_MS]
  .filter((v) => v !== undefined && v !== "")
  .map(Number);
const threshold = bars.length > 0 ? Math.min(...bars) : Infinity;
// Files are shown from the repository root, whatever project the run started in.
const root = process.env.FORGE_SLOW_TESTS_ROOT ?? process.cwd();

export default async function* slowTestsReporter(source) {
  for await (const event of source) {
    if (event.type !== "test:pass" && event.type !== "test:fail") continue;
    const { name, file, details } = event.data;
    if (details?.type === "suite") continue;
    const ms = details?.duration_ms ?? 0;
    if (ms < threshold) continue;
    const shown = file ? relative(root, file) : "";
    yield `${shown}\t${name.replace(/[\t\n]/g, " ")}\t${Math.round(ms)}\n`;
  }
}
