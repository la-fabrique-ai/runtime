// A node:test reporter that writes the tests at or above a duration, one line each:
//   <file>\t<test name>\t<duration in ms>
// It writes only to its destination (--test-reporter-destination), never to the
// screen: tests/lib/run-node-tests.sh adds it next to the usual reporter when a
// slow-test list is asked for. The threshold (ms) is read from FORGE_SLOW_TESTS_MS.
// A suite is not a test: its duration is the sum of its tests', which it would repeat.
import { relative } from "node:path";

const threshold = Number(process.env.FORGE_SLOW_TESTS_MS ?? "0");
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
