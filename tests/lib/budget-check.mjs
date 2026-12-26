// The duration budget of one test run: tests/lib/run-node-tests.sh calls it after
// node --test with the tests the reporter kept (file, name, ms: tab-separated), the
// budget in ms and the exceptions file (tests/lib/test-budget-exceptions.tsv).
//   node budget-check.mjs <times.tsv> <budget-ms> <exceptions.tsv>
// It prints each test over the budget that no exception names, with its duration,
// and exits 1 if there is one. An exception line is
//   <file from the repo root><TAB><test name, "*" stands for any text><TAB><reason>
// a line without its three fields (a reason above all) is refused: exit 2.
import { readFileSync } from "node:fs";

const [timesFile, budgetMs, exceptionsFile] = process.argv.slice(2);
const budget = Number(budgetMs);

const exceptions = [];
readFileSync(exceptionsFile, "utf8").split("\n").forEach((line, i) => {
  if (line.trim() === "" || line.startsWith("#")) return;
  const [file, name, reason] = line.split("\t").map((f) => f?.trim());
  if (!file || !name || !reason) {
    console.error(`${exceptionsFile}:${i + 1}: an exception has three tab-separated fields: file, test name, reason`);
    process.exit(2);
  }
  const pattern = name.split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  exceptions.push({ file, name: new RegExp(`^${pattern}$`) });
});

const over = [];
for (const line of readFileSync(timesFile, "utf8").split("\n")) {
  if (line === "") continue;
  const [file, name, ms] = line.split("\t");
  if (Number(ms) < budget) continue;
  if (exceptions.some((e) => e.file === file && e.name.test(name))) continue;
  over.push({ file, name, ms: Number(ms) });
}

if (over.length > 0) {
  console.error(`tests over the duration budget (${budget / 1000} s), not in tests/lib/test-budget-exceptions.tsv:`);
  for (const t of over.sort((a, b) => b.ms - a.ms)) {
    console.error(`  ${t.file}: ${t.name}: ${(t.ms / 1000).toFixed(1)} s`);
  }
  process.exit(1);
}
