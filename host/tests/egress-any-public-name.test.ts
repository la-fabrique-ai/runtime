import { test } from "node:test";
import assert from "node:assert/strict";
import { proxyPlan } from "../../shared/src/system/ipv4.ts";
import { squidConfig } from "../src/services/egress/proxy.ts";

const plan = proxyPlan("10.77.0.1/24", 0);
const rules = (conf: string) => conf.split("\n").filter((l) => l.startsWith("http_access"));

// Raison 1 : la liste « tout nom public » ne doit jamais ouvrir une adresse en chiffres, une destination
// privée ou un autre port ; le réglage ne change que la règle qui laisse passer un nom.
test("every public name: the refusals of the closed list stay, and a listed-name rule is replaced by a public-destination rule", () => {
  const open = rules(squidConfig(plan, { hasEntries: false, anyPublicName: true }));
  assert.deepEqual(open, [
    "http_access deny !Safe_ports",
    "http_access deny CONNECT !SSL_ports",
    "http_access deny ftp",
    "http_access deny iplit",
    "http_access allow relayport relay_hosts !privdst",
    "http_access deny relayport",
    "http_access allow agents !privdst",
    "http_access deny all",
  ]);
  // The refusals come before the allow: an IP literal and a bad port never reach it.
  const allow = open.indexOf("http_access allow agents !privdst");
  for (const deny of ["http_access deny !Safe_ports", "http_access deny iplit", "http_access deny CONNECT !SSL_ports"]) {
    assert.ok(open.indexOf(deny) < allow, deny);
  }
});

test("every public name: a name that resolves to a private address is refused by the privdst rule, 127/8 and 0/8 included", () => {
  const conf = squidConfig(plan, { hasEntries: true, anyPublicName: true });
  const priv = conf.split("\n").find((l) => l.startsWith("acl privdst dst"))!.split(" ");
  for (const net of ["127.0.0.0/8", "0.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16", "::1"]) {
    assert.ok(priv.includes(net), net);
  }
  assert.ok(!conf.includes("acl allowed dstdomain"), "no list is read when every public name passes");
});

test("the closed list is unchanged: the same rules as before the setting existed", () => {
  const closed = squidConfig(plan, { hasEntries: true });
  assert.deepEqual(closed, squidConfig(plan, { hasEntries: true, anyPublicName: false }));
  assert.ok(rules(closed).includes("http_access allow agents allowed !privdst"));
  assert.ok(!rules(closed).includes("http_access allow agents !privdst"));
});
