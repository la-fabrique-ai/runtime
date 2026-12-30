// The sample states against the screens (T-231.2): every page of the new console and every tab of a ticket's page has a state a capture can name, and the list
// shot.sh reads is the one of sample/states.ts. Also the refusals of shot.sh that need no app: an unknown width, an unknown state.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { STATES } from "../console/sample/states.ts";
import { MENU_PAGE_KEYS } from "../console/screen-next/model/menu-model.ts";
import { TABS } from "../console/screen-next/ticket/tabs.ts";

const console_ = join(import.meta.dirname, "..", "console");
const shared = (name: string) => STATES[name] as Record<string, any>;
const onNext = Object.values(STATES).filter((s) => s.layout === "console-next") as Record<string, any>[];
const pageOf = (s: Record<string, any>): string => {
  if (s["next.openAt"] !== undefined) return "ticket";
  const page = String(s["next.page"] ?? "you");
  return page.startsWith("brief:") ? "brief" : page;
};

test("each page of the new console has a sample state that opens it with no click", () => {
  for (const page of [...MENU_PAGE_KEYS, "hosts", "brief", "ticket"]) assert.ok(onNext.some((s) => pageOf(s) === page), `no state for the page ${page}`);
});

test("each tab of a ticket's page has a sample state that opens it with no click", () => {
  const tabs = new Set(onNext.map((s) => s["next.openAt"]?.tab));
  for (const tab of TABS) assert.ok(tabs.has(tab), `no state for the tab ${tab}`);
});

test("shot.sh reads the same list of states, and takes only those names and the two widths", () => {
  const run = (...args: string[]) => spawnSync("/bin/sh", [join(console_, "shot.sh"), ...args], { encoding: "utf8", input: "", env: { PATH: `${join(process.execPath, "..")}:/usr/bin:/bin`, HERDR_APP_BIN: "herdr-app-absent" } });
  const list = spawnSync(process.execPath, [join(console_, "sample", "install-sample.ts"), "--list"], { encoding: "utf8" });
  assert.deepEqual(list.stdout.split("\n").filter(Boolean), Object.keys(STATES));
  assert.ok(shared("next-ticket-qa"), "a state named in the list exists");
  const width = run("console", "issues", "--width", "1000");
  assert.equal(width.status, 1);
  assert.match(width.stderr, /1440 et 960/);
  const unknown = run("console", "issues", "../x");
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /inconnu/);
});

test("without a width both are taken; each state and width says it is not taken, and the exit is not zero", () => {
  const r = spawnSync("/bin/sh", [join(console_, "shot.sh"), "console", "issues", "start"], { encoding: "utf8", input: "", env: { PATH: `${join(process.execPath, "..")}:/usr/bin:/bin`, HERDR_APP_BIN: "herdr-app-absent" } });
  assert.equal(r.status, 2);
  const lines = r.stdout.split("\n").filter(Boolean);
  assert.deepEqual(lines.map((l) => l.split(" : ").slice(0, 2).join(" ")), ["non prise issues 1440", "non prise issues 960", "non prise start 1440", "non prise start 960"]);
  assert.doesNotMatch(r.stdout, /\.png/);
});
