// The program fail2ban's ignorecommand runs (host/ansible/roles/fail2ban): it
// receives an address that a client chose, and exits 0 only for one that logged
// in by key lately. It reads sshd's journal entries; here, a file of them.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PROGRAM = join(import.meta.dirname, "../ansible/roles/fail2ban/files/fail2ban-ignore-authenticated");
const DAY = 86_400_000;
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "forge-f2b-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

type Entry = { MESSAGE: string; ageDays?: number; _SYSTEMD_UNIT?: string; _COMM?: string };
const accepted = (address: string, ageDays = 1): Entry => ({
  MESSAGE: `Accepted publickey for alice from ${address} port 51234 ssh2: ED25519 SHA256:abc/def+ghi`, ageDays,
});
// Exit code of the program for an address, with the given journal.
const run = (address: string, entries: Entry[], extra: string[] = []) => {
  const file = join(dir, "journal.jsonl");
  writeFileSync(file, entries.map((e) => JSON.stringify({
    _SYSTEMD_UNIT: "ssh.service", _COMM: "sshd-session", ...e,
    __REALTIME_TIMESTAMP: String((Date.now() - (e.ageDays ?? 0) * DAY) * 1000),
  })).join("\n") + "\nnot json\n");
  return spawnSync("python3", ["-I", PROGRAM, "--input", file, ...extra, address]).status;
};

test("an address that logged in by key within the window is ignored", () => {
  assert.equal(run("198.51.100.7", [accepted("198.51.100.7", 29)]), 0);
  assert.equal(run("2001:db8::7", [accepted("2001:db8:0:0:0:0:0:7")]), 0);
  assert.equal(run("198.51.100.7", [accepted("::ffff:198.51.100.7")]), 0);
});

test("an address whose last login is older than the window, or never seen, is not", () => {
  assert.equal(run("198.51.100.7", [accepted("198.51.100.7", 31)]), 1);
  assert.equal(run("198.51.100.7", [accepted("198.51.100.8")]), 1);
  assert.equal(run("198.51.100.7", []), 1);
  assert.equal(run("198.51.100.7", [accepted("198.51.100.7", 10)], ["--days", "5"]), 1);
});

test("a journal entry forged by a client does not count", () => {
  const forged = [
    // A client's user name, in the line sshd logs for its failure.
    "Failed password for invalid user Accepted publickey for alice from 198.51.100.7 port 1 ssh2 from 203.0.113.9 port 2 ssh2",
    "Invalid user x from 203.0.113.9 port 1\nAccepted publickey for alice from 198.51.100.7 port 1 ssh2",
    "Accepted password for alice from 198.51.100.7 port 1 ssh2",
  ].map((MESSAGE) => ({ MESSAGE }));
  assert.equal(run("198.51.100.7", forged), 1);
  assert.equal(run("203.0.113.9", forged), 1);
  // The same line from another unit or command (logger, another service) is not sshd's.
  assert.equal(run("198.51.100.7", [{ ...accepted("198.51.100.7"), _COMM: "logger" }]), 1);
  assert.equal(run("198.51.100.7", [{ ...accepted("198.51.100.7"), _SYSTEMD_UNIT: "evil.service" }]), 1);
});

test("what is not an IP address is refused, whatever the journal holds", () => {
  const journal = [accepted("198.51.100.7")];
  for (const bad of ["198.51.100.7; true", "198.51.100.0/24", "198.51.*", "", "-h", "--days=0"]) {
    assert.equal(run(bad, journal), 1, bad);
  }
});
