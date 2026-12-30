// T-232 : le réglage `screens` d'un dépôt. Règle 7 (la décision « change un écran » sert à l'hôte et à la QA) et règle 1 (un réglage
// mal formé n'est jamais lu à moitié : l'agent ne doit pas pouvoir en faire un par une faute).
import { test } from "node:test";
import assert from "node:assert/strict";
import { changesScreen, checkedScreens, screensProblem, type ScreensSetting } from "../src/config/screens.ts";
import { parseProject } from "../src/config/project-config.ts";

const screens: ScreensSetting = { widths: [1440, 960], command: "sh shot.sh", dirs: ["app/screen", "app/pages"] };

test("a diff that touches a screen folder changes a screen; a diff outside them, or a project that declares nothing, does not", () => {
  assert.equal(changesScreen(screens, ["README.md", "app/screen/main.ts"]), true);
  assert.equal(changesScreen(screens, ["app/pages"]), true);
  assert.equal(changesScreen(screens, ["app/screens-old/a.ts", "app/screen.ts", "docs/app/screen/x.md"]), false);
  assert.equal(changesScreen(screens, []), false);
  assert.equal(changesScreen(undefined, ["app/screen/main.ts"]), false);
});

test("a malformed setting is refused whole, with what is wrong", () => {
  const bad: unknown[] = [
    null, [], { widths: [1440], command: "x" }, { ...screens, extra: 1 },
    { ...screens, widths: [] }, { ...screens, widths: [1440, 1440] }, { ...screens, widths: [10] }, { ...screens, widths: ["1440"] },
    { ...screens, command: "" }, { ...screens, command: "a\nb" },
    { ...screens, dirs: [] }, { ...screens, dirs: ["/abs"] }, { ...screens, dirs: ["a/../b"] }, { ...screens, dirs: ["a b"] }, { ...screens, dirs: ["a/"] },
  ];
  for (const b of bad) {
    assert.notEqual(screensProblem(b), null, JSON.stringify(b));
    assert.throws(() => checkedScreens(b));
  }
  assert.equal(screensProblem(screens), null);
});

test("the project config reads screens, and refuses a malformed one with the key", () => {
  const raw = (s: unknown) => ({ repositories: { web: { repo: "o/web", ...(s === undefined ? {} : { screens: s }) } }, executors: { count: 1 }, tickets: { base: "~/t" } });
  assert.deepEqual(parseProject("/c.json", raw(screens))!.repositories.web!.screens, screens);
  assert.equal(parseProject("/c.json", raw(undefined))!.repositories.web!.screens, undefined);
  assert.throws(() => parseProject("/c.json", raw({ ...screens, widths: [] })), /repositories\.web\.screens/);
});
