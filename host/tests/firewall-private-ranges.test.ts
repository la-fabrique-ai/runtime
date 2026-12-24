import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { REJECTED_RANGES } from "../../shared/src/system/ipv4.ts";

// Raison 2 : la chaîne de sortie de l'hôte (rôle firewall) refuse les plages
// privées que refusent déjà les règles d'accès des instances : deux listes
// écrites à deux endroits, la même des deux côtés. Le multicast (224/4), que
// l'hôte peut utiliser (mDNS), est la seule plage des instances qu'il ne refuse pas.
test("the firewall role refuses the IPv4 ranges the instances' access rules refuse, except multicast", () => {
  const defaults = readFileSync(join(import.meta.dirname, "..", "ansible", "roles", "firewall", "defaults", "main.yml"), "utf8");
  const block = /^firewall_private_ranges_v4:\n((?:  - \S+\n)+)/m.exec(defaults)?.[1] ?? "";
  const role = block.split("\n").filter(Boolean).map((l) => l.replace(/^ {2}- /, ""));
  assert.deepEqual([...role].sort(), REJECTED_RANGES.filter((r) => r !== "224.0.0.0/4").sort());
});
