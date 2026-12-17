import { test } from "node:test";
import assert from "node:assert/strict";
import { refuseReplace } from "../src/container-api/missions.ts";
import type { HeldMission } from "../../shared/src/container-api/missions.ts";

// Les refus du verbe `replace` par l'hôte (frontière : un replacement ne doit
// ni écraser ce qu'un exécuteur écrit, ni se faire sur une base que la branche
// n'a pas). Un test par refus, plus le passage.
const req = { repository: "r", branch: "agent/T-1.1", base: "origin/main" };
const held = (over: Partial<HeldMission>): HeldMission =>
  ({ kind: "dev", ticket: "T-1", subtask: "T-1.1", repository: "r", branch: "agent/T-1.1", base: "origin/main", ...over });
const record = { base: "origin/main" };

test("replace is refused on a branch an executor holds", () => {
  assert.throws(() => refuseReplace(req, [{ name: "exec-1", held: null }, { name: "exec-2", held: held({}) }], record), /exec-2 holds T-1\.1/);
});

test("replace is refused when an executor's mission key cannot be read", () => {
  assert.throws(() => refuseReplace(req, [{ name: "exec-1", held: "unreadable" }], record), /unreadable/);
});

test("replace is refused for a base that is not the one noted for the branch", () => {
  assert.throws(() => refuseReplace({ ...req, base: "agent/T-0.9" }, [], record), /its base is origin\/main, not agent\/T-0\.9/);
});

test("replace passes when others hold other branches or another repository's branch of the same name", () => {
  refuseReplace(req, [
    { name: "exec-1", held: held({ branch: "agent/T-1.2", subtask: "T-1.2" }) },
    { name: "exec-2", held: held({ repository: "other" }) },
  ], record);
  refuseReplace(req, [], null);
});
