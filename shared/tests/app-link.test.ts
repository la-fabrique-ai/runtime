import { test } from "node:test";
import assert from "node:assert/strict";
import { APP_PERMISSIONS, appCreationLink, appName } from "../src/contributor/app-link.ts";

// Contrat avec GitHub : la page de création lit ces paramètres (essai du mainteneur, design 4.1).
test("the link opens the organisation's App page with the closed list of permissions", () => {
  const u = new URL(appCreationLink({ organisation: "my-org", hostName: "forge-lab" }));
  assert.equal(u.origin + u.pathname, "https://github.com/organizations/my-org/settings/apps/new");
  assert.deepEqual(Object.fromEntries(u.searchParams), {
    name: "forge-forge-lab", url: "https://github.com/my-org", public: "false", webhook_active: "false",
    contents: "write", pull_requests: "write", checks: "read", statuses: "read", actions: "read",
  });
  assert.deepEqual(Object.keys(APP_PERMISSIONS).length, 5);
});

test("an organisation or host name that could change the link is refused", () => {
  for (const organisation of ["", "a/b", "a?x=1", "-a", "a b", "a".repeat(40)]) {
    assert.throws(() => appCreationLink({ organisation, hostName: "h" }), /organisation/);
  }
  assert.throws(() => appName("h&public=true"), /host name/);
  assert.ok(appName("x".repeat(60)).length <= 34);
});
