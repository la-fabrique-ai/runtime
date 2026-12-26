import { test } from "node:test";
import assert from "node:assert/strict";
import { proxyPlan } from "../../shared/src/system/ipv4.ts";
import { PRIVATE_DESTINATIONS, squidConfig } from "../src/services/egress/proxy.ts";

// A bug that happened (rule 6): squid 7 read `::ffff:0:0/96` as an IPv4 range with mask 0, so `privdst`
// matched every IPv4 address and the proxy refused every public name. squid is not available to the
// unit tests, so this checks the shape that made squid warn "covered by 0.0.0.0/0": an IPv4-mapped
// IPv6 range, or any range that is the whole IPv4 space.
test("no private range is one squid reads as the whole IPv4 space", () => {
  for (const net of PRIVATE_DESTINATIONS) {
    assert.doesNotMatch(net, /^::ffff:/i, net);
    assert.doesNotMatch(net, /^(0\.0\.0\.0|::)\/0$/, net);
  }
  const conf = squidConfig(proxyPlan("10.77.0.1/24", 0), { hasEntries: true, anyPublicName: true });
  const priv = conf.split("\n").find((l) => l.startsWith("acl privdst dst"))!;
  assert.ok(!/::ffff/i.test(priv));
});
