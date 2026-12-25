import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { cmdLog } from "../src/commands/runtime/egress-log.ts";
import { parseJournalLine } from "../src/services/egress/journal.ts";
import { JOURNAL_FORMAT, JOURNAL_LOGROTATE, squidConfig } from "../src/services/egress/proxy.ts";
import { proxyPlan } from "../../shared/src/system/ipv4.ts";

// Contrat : la ligne que squid écrit (JOURNAL_FORMAT) et que l'hôte lit (parseJournalLine).
test("a journal line gives time, client, name, port, decision and size", () => {
  assert.deepEqual(parseJournalLine("1760745600.123 10.77.0.57 api.anthropic.com 443 TCP_TUNNEL/200 3901"),
    { time: "2025-10-18T00:00:00Z", client: "10.77.0.57", result: "allowed", host: "api.anthropic.com", port: "443", bytes: "3901" });
  assert.equal(parseJournalLine("1760745600.1 10.77.0.57 example.org 443 TCP_DENIED/403 10")!.result, "denied");
  assert.equal(parseJournalLine("1760745600.1 10.77.0.57 - - NONE_NONE/400 10")!.result, "error");
});

test("a line with a path, parameters or a header is not read: the format has six fields and no more", () => {
  assert.equal(parseJournalLine("1760745600.1 10.77.0.57 example.org 80 TCP_MISS/200 10 /secret?token=abc"), null);
  assert.equal(parseJournalLine("1760745600.1 10.77.0.57 http://example.org/a?b=c 80 TCP_MISS/200 10"), null);
  assert.equal(parseJournalLine(""), null);
  assert.equal(parseJournalLine("x.y 10.77.0.57 example.org 80 TCP_MISS/200 10"), null);
});

test("the format squid writes names the host and the port, never the URL, a path, a parameter or a header", () => {
  const codes = JOURNAL_FORMAT.split(" ");
  assert.equal(codes.length, 6);
  // Allowed: time, client address, request host, request port, status, bytes sent.
  assert.deepEqual(codes, ["%ts.%03tu", "%>a", "%>rd", "%>rP", "%Ss/%>Hs", "%<st"]);
  assert.ok(!/%\{|%>?ru|%>?rp|%>?h|%<h|%>?rm|%>?ea|%ru/.test(JOURNAL_FORMAT.replace("%>rP", "").replace("%>rd", "")), JOURNAL_FORMAT);
  const conf = squidConfig(proxyPlan("10.77.0.1/24", 0), { hasEntries: true });
  assert.ok(conf.includes(`logformat forge ${JOURNAL_FORMAT}`));
  assert.ok(conf.includes("access_log daemon:/var/log/squid/access.log forge"));
  assert.match(JOURNAL_LOGROTATE, /maxsize 10M/);
});

// Le filtre par conteneur se fait avant la coupe des dernières lignes.
test("the container filter runs before the last lines are kept", async () => {
  const fake = FakeIncus.withRuntime();
  fake.addInstance("agent-forge", "agent-o-r", { ipv4: "10.77.0.57" });
  const quiet = "1760745600.000 10.77.0.57 api.anthropic.com 443 TCP_TUNNEL/200 5";
  const noisy = Array.from({ length: 500 }, (_, i) => `1760745700.${String(i).padStart(3, "0")} 10.77.0.99 example.org 443 TCP_DENIED/403 1`);
  const log = [quiet, ...noisy].join("\n");
  const c = fakeContext({ incus: fake, rules: [{ match: "tail -c 3145728 /var/log/squid/access.log", stdout: log }, { match: "list-leases", stdout: "[]" }] });
  fake.instances.get("agent-forge")!.get("agent-o-r")!.config["user.forge.repo"] = "o/r";
  await cmdLog(c, "o/r");
  assert.equal(c.out_lines.length, 2, c.out_lines.join("\n"));
  assert.match(c.out_lines[1], /agent-o-r\s+allowed\s+api\.anthropic\.com\s+443\s+5$/);
  const all = fakeContext({ incus: fake, rules: [{ match: "tail -c 3145728 /var/log/squid/access.log", stdout: log }, { match: "list-leases", stdout: "[]" }] });
  await cmdLog(all, undefined);
  assert.equal(all.out_lines.length, 201, "200 lines and the header");
});
