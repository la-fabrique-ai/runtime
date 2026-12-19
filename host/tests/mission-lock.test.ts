import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ForgeError } from "../../shared/src/system/context.ts";
import { missionChangeTarget, withMissionLock } from "../src/container-api/mission-lock.ts";

let dir: string;
let lock: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "forge-mission-lock-"));
  lock = join(dir, "api", "mission.lock");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

// Un verrou tenu par un autre processus : son dossier et son `owner`.
function heldBy(pid: number, owner = `${pid} ${randomUUID()}\n`): void {
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, "owner"), owner);
}
const deadPid = () => Number(spawnSync("sh", ["-c", "echo $$"], { encoding: "utf8" }).stdout.trim());
const left = () => readdirSync(join(dir, "api")).filter((n) => !existsSync(join(dir, "api", n, "retired", "owner")));

test("the lock holds this process's pid and token while the change runs, and is gone after, even on a refusal", async () => {
  const seen = await withMissionLock(async () => readFileSync(join(lock, "owner"), "utf8"), { path: lock });
  assert.match(seen, new RegExp(`^${process.pid} [0-9a-f-]{36}\\n$`));
  assert.equal(existsSync(lock), false);
  await assert.rejects(withMissionLock(async () => { throw new Error("refused"); }, { path: lock }), /refused/);
  assert.deepEqual(left(), []);
});

test("a lock another live process holds is waited for, then taken once it is released", async () => {
  const other = spawn("sleep", ["30"]);
  try {
    heldBy(other.pid!);
    let waited = 0;
    // L'autre processus libère son verrou pendant la troisième attente.
    const sleep = async (_ms: number) => { if (++waited === 3) rmSync(lock, { recursive: true }); };
    const ran = await withMissionLock(async () => "ran", { path: lock, sleep });
    assert.equal(ran, "ran");
    assert.equal(waited, 3);
  } finally {
    other.kill();
  }
});

test("a second process waits for the first one's change, then runs its own", async () => {
  // Le premier : un vrai processus Node qui prend le verrou et ne le rend que quand le test lui écrit (T-69 : pas de
  // durée fixe, que la charge peut écouler avant que le second ait demandé le verrou).
  const script = `import { withMissionLock } from ${JSON.stringify(join(import.meta.dirname, "..", "src", "container-api", "mission-lock.ts"))};
await withMissionLock(async () => { console.log("held"); await new Promise((r) => process.stdin.once("data", r)); }, { path: ${JSON.stringify(lock)} });`;
  const first = spawn("node", ["--input-type=module", "-e", script]);
  // Les écouteurs d'abord : sous charge, le premier peut avoir fini (et son
  // évènement `close` être passé) avant que le second ait rendu le verrou.
  let stderr = "";
  first.stderr.on("data", (d) => { stderr += d; });
  const closed = new Promise<number | null>((resolve) => first.on("close", resolve));
  const held = new Promise<void>((resolve) => first.stdout.on("data", () => resolve()));
  // Un premier qui meurt avant de tenir le verrou fait échouer le test, au lieu de le bloquer.
  await Promise.race([held, closed.then((code) => { throw new Error(`the first process ended (${code}) before holding the lock: ${stderr}`); })]);
  // Le premier rend le verrou après un délai quelconque ; le second ne doit entrer qu'après ce signal (l'ordre décide, pas la durée).
  let released = false;
  setTimeout(() => { released = true; first.stdin.end("go\n"); }, 100);
  await withMissionLock(async () => {
    assert.equal(released, true, "the second one waited for the first one's release");
  }, { path: lock });
  assert.equal(await closed, 0, stderr);
});

test("a lock whose holder is dead is taken over at once", async () => {
  heldBy(deadPid());
  let waited = 0;
  await withMissionLock(async () => {}, { path: lock, sleep: async () => { waited++; } });
  assert.equal(waited, 0);
});

test("two waiters that see the same dead holder: one takes it over, the changes never overlap", async () => {
  heldBy(deadPid());
  // Les deux appels lisent le même détenteur mort avant que l'un ne le reprenne.
  let reached = 0;
  let release!: () => void;
  const both = new Promise<void>((resolve) => { release = resolve; });
  const beforeTakeover = async () => { if (++reached === 2) release(); await both; };
  let active = 0;
  let overlap = false;
  const change = async () => {
    if (++active > 1) overlap = true;
    await new Promise((r) => setTimeout(r, 30));
    active--;
  };
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.min(ms, 5)));
  await Promise.all([1, 2].map(() => withMissionLock(change, { path: lock, sleep, beforeTakeover })));
  assert.equal(reached, 2);
  assert.equal(overlap, false);
  assert.equal(readdirSync(join(dir, "api")).filter((n) => n.startsWith("mission.lock.dead-") && existsSync(join(dir, "api", n, "retired", "owner"))).length, 1);
  assert.deepEqual(left(), []);
});

test("an existing empty lock has no readable owner and stays held", async () => {
  mkdirSync(lock, { recursive: true });
  await assert.rejects(withMissionLock(async () => assert.fail("empty lock replaced"), { path: lock, waitMs: 0 }), /no valid owner/);
  assert.deepEqual(readdirSync(lock), []);
});

// Un verrou vivant arrive toujours en place avec son `owner` : un `owner` absent
// ou malformé ne se reprend jamais (le lire pendant un échange de verrou ne
// doit pas faire prendre le nouveau, vivant, pour abandonné).
test("a lock whose owner is missing or malformed is never taken over: refused after the wait, naming its path", async () => {
  for (const make of [
    () => { mkdirSync(lock, { recursive: true }); writeFileSync(join(lock, "pid"), "1\n"); },
    () => heldBy(0, "not an owner\n"),
  ]) {
    make();
    let ran = false;
    await assert.rejects(withMissionLock(async () => { ran = true; }, { path: lock, waitMs: 0 }),
      (e: Error) => e.message.includes(lock) && /no valid owner/.test(e.message));
    assert.equal(ran, false);
    assert.ok(existsSync(lock), "left alone");
    rmSync(lock, { recursive: true });
  }
});

test("a lock still held past the wait is refused, and left alone", async () => {
  const other = spawn("sleep", ["30"]);
  try {
    heldBy(other.pid!);
    let t = 0;
    const clock = { now: () => t, sleep: async (ms: number) => { t += ms; } };
    await assert.rejects(withMissionLock(async () => {}, { path: lock, waitMs: 1000, ...clock }),
      /the host is busy with another mission change/);
    assert.ok(existsSync(join(lock, "owner")), "the other process's lock is left alone");
  } finally {
    other.kill();
  }
});

test("an owner write that fails leaves no lock behind", async () => {
  let ran = false;
  // `owner` déjà là comme dossier : l'écriture échoue (EISDIR).
  const beforeOwnerWrite = (tmp: string) => mkdirSync(join(tmp, "owner"));
  await assert.rejects(withMissionLock(async () => { ran = true; }, { path: lock, beforeOwnerWrite }));
  assert.equal(ran, false);
  assert.deepEqual(left(), []);
});

test("a reused live PID cannot keep a lock from another boot or another incarnation of the process", async () => {
  const procRoot = join(dir, "proc");
  const bootFile = join(procRoot, "sys/kernel/random/boot_id");
  const statFile = join(procRoot, String(process.pid), "stat");
  mkdirSync(join(procRoot, "sys/kernel/random"), { recursive: true });
  mkdirSync(join(procRoot, String(process.pid)));
  const stat = (start: number) => `${process.pid} (forge ) worker) S ${Array(18).fill("0").join(" ")} ${start} 0\n`;
  const opts = { path: lock, waitMs: 0, procRoot };
  const boot = randomUUID();
  for (const change of ["boot", "process"]) {
    writeFileSync(bootFile, boot);
    writeFileSync(statFile, stat(12));
    const saved = join(dir, change);
    await withMissionLock(async () => {
      await assert.rejects(withMissionLock(async () => assert.fail("live owner displaced"), opts), /busy/);
      cpSync(lock, saved, { recursive: true });
    }, opts);
    cpSync(saved, lock, { recursive: true });
    if (change === "boot") writeFileSync(bootFile, randomUUID());
    else writeFileSync(statFile, stat(13));
    assert.equal(await withMissionLock(async () => "recovered", opts), "recovered");
  }
});

test("a late claimant cannot retire the new live holder after the old takeover marker is gone", async () => {
  heldBy(deadPid());
  const beforeTakeover = () => {
    rmSync(lock, { recursive: true });
    heldBy(process.pid);
  };
  await assert.rejects(withMissionLock(async () => assert.fail("displaced a live holder"),
    { path: lock, waitMs: 0, beforeTakeover }), /busy/);
  assert.match(readFileSync(join(lock, "owner"), "utf8"), new RegExp(`^${process.pid} `));
});

test("recovery can finish after a claimant crashes and a paused legacy claimant cannot move the live successor", async () => {
  const pid = deadPid(), token = randomUUID();
  heldBy(pid, `${pid} ${token}\n`);
  mkdirSync(`${lock}.takeover-${token}`); // legacy claim, possibly still running
  const tomb = `${lock}.dead-${token}`;
  const opts = { path: lock, waitMs: 0 };
  await withMissionLock(async () => {
    assert.throws(() => renameSync(lock, tomb), /ENOTEMPTY|EEXIST/); // the old claimant resumes
    assert.match(readFileSync(join(lock, "owner"), "utf8"), new RegExp(`^${process.pid} `));
  }, opts);
  assert.equal(readFileSync(join(tomb, "retired/owner"), "utf8"), `${pid} ${token}\n`);
  // Reconstruct a crash after the new guard appeared but before the atomic rename.
  renameSync(join(tomb, "retired"), lock);
  assert.equal(await withMissionLock(async () => "recovered", opts), "recovered");
});

test("a missing boot ID reports a lock diagnostic and never enters the critical section", async () => {
  await assert.rejects(withMissionLock(async () => assert.fail("ran"), { path: lock, procRoot: join(dir, "proc") }),
    (error: Error) => error instanceof ForgeError && error.message.includes(lock) && /boot/i.test(error.message));
  assert.equal(existsSync(lock), false);
});

test("restricted proc visibility preserves a live owner, and malformed identity names the correct lock", async () => {
  const procRoot = join(dir, "proc");
  const boot = randomUUID();
  const pilot = join(dir, "pilot.lock");
  mkdirSync(join(procRoot, "sys/kernel/random"), { recursive: true });
  writeFileSync(join(procRoot, "sys/kernel/random/boot_id"), boot);
  mkdirSync(join(procRoot, String(process.pid)));
  writeFileSync(join(procRoot, String(process.pid), "stat"), `${process.pid} (forge) S ${Array(18).fill("0").join(" ")} 42 0\n`);
  const other = spawn("sleep", ["30"]);
  try {
    const token = randomUUID();
    mkdirSync(pilot);
    const owner = `${other.pid} ${token}\n`;
    writeFileSync(join(pilot, "owner"), owner);
    // hidepid=2 hides the entire directory of another user's live PID.
    for (const [identity, diagnostic] of [[`${boot} 12\n`, /busy/], ["broken\n", /no valid owner/]] as const) {
      writeFileSync(join(pilot, `identity-${token}`), identity);
      await assert.rejects(withMissionLock(async () => assert.fail("displaced a live holder"), { path: pilot, procRoot, waitMs: 0 }),
        (error: Error) => {
          assert.match(error.message, diagnostic);
          if (identity === "broken\n") {
            assert.ok(error.message.includes(pilot));
            assert.doesNotMatch(error.message, /mission lock|remove|delete/i);
          }
          return true;
        });
      assert.equal(readFileSync(join(pilot, "owner"), "utf8"), owner);
    }
  } finally { other.kill(); }
});

test("a zero-wait contender whose owner lookup raced with a replacement reports contention", async () => {
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, "old"), "unreadable owner");
  let reads = 0;
  let entered = false;
  let release!: () => void;
  let successor: Promise<void> | undefined;
  const now = () => {
    if (++reads === 2) {
      // The old holder leaves after the first owner read. A third process wins
      // before the losing caller reports the result of its zero-length wait.
      rmSync(lock, { recursive: true });
      successor = withMissionLock(() => new Promise<void>(resolve => { release = resolve; }), { path: lock });
    }
    return 0;
  };
  try {
    await assert.rejects(withMissionLock(async () => { entered = true; }, { path: lock, waitMs: 0, now }), /busy/);
    assert.equal(entered, false);
    assert.ok(existsSync(join(lock, "owner")));
  } finally {
    release?.();
    await successor;
  }
});

test("four-field Linux owners stay held until the host boot or process start changes", async () => {
  const procRoot = join(dir, "proc");
  const bootFile = join(procRoot, "sys/kernel/random/boot_id");
  const statFile = join(procRoot, String(process.pid), "stat");
  mkdirSync(join(procRoot, "sys/kernel/random"), { recursive: true });
  mkdirSync(join(procRoot, String(process.pid)));
  const boot = randomUUID();
  writeFileSync(bootFile, boot);
  writeFileSync(statFile, `${process.pid} (forge ) worker) S ${Array(18).fill("0").join(" ")} 42 0\n`);
  const opts = { path: lock, procRoot, waitMs: 0 };
  const token = randomUUID();
  heldBy(process.pid, `${process.pid} ${token} ${boot} 42\n`);
  await assert.rejects(withMissionLock(async () => assert.fail("live owner displaced"), opts), /busy/);
  for (const [ownerBoot, start] of [[boot, "41"], [randomUUID(), "42"]]) {
    const deadToken = randomUUID();
    const owner = `${process.pid} ${deadToken} ${ownerBoot} ${start}\n`;
    heldBy(process.pid, owner);
    assert.equal(await withMissionLock(async () => "recovered", opts), "recovered");
    assert.equal(readFileSync(join(`${lock}.dead-${deadToken}`, "retired", "owner"), "utf8"), owner);
  }
});

test("an abandoned legacy takeover marker does not block recovery of the dead owner", async () => {
  const dead = `${deadPid()} ${randomUUID()}\n`;
  heldBy(0, dead);
  const marker = `${lock}.takeover-${dead.split(" ")[1]!.trim()}`;
  mkdirSync(marker);
  utimesSync(marker, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
  let waited = 0;
  const ran = await withMissionLock(async () => "ran", { path: lock, waitMs: 1_000, sleep: async () => { waited++; } });
  assert.equal(ran, "ran");
  assert.ok(waited <= 1, String(waited));
});

test("the executor whose mission changes is read from the lock while a live process holds it (#190, point 11)", async () => {
  assert.equal(missionChangeTarget(lock), null);
  const seen = await withMissionLock(async () => missionChangeTarget(lock), { path: lock, target: "agent-executor-2" });
  assert.equal(seen, "agent-executor-2");
  heldBy(deadPid());
  writeFileSync(join(lock, "target"), "agent-executor-1");
  assert.equal(missionChangeTarget(lock), null, "a dead holder changes nothing");
});

test("a takeover marker whose claimer still lives is never removed, however old: the lock is refused after the wait", async () => {
  const other = spawn("sleep", ["30"]);
  try {
    const dead = `${deadPid()} ${randomUUID()}\n`;
    heldBy(0, dead);
    const marker = `${lock}.takeover-${dead.split(" ")[1]!.trim()}`;
    mkdirSync(marker);
    writeFileSync(join(marker, "owner"), `${other.pid} ${randomUUID()}\n`);
    utimesSync(marker, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    let t = 0;
    await assert.rejects(withMissionLock(async () => {}, { path: lock, waitMs: 1_000, now: () => t, sleep: async () => { t += 300; } }), /busy/);
    assert.ok(existsSync(marker));
  } finally {
    other.kill();
  }
});

test("a late caller that read a dead holder never takes over the live lock that followed, even once the dead claimer's marker is old", async () => {
  // D et B lisent le détenteur mort X, puis traînent. A reprend, finit et sort
  // (sa marque reste, son auteur est mort) ; C, vivant, tient le verrou.
  const c = spawn("sleep", ["30"]);
  try {
    const x = `${deadPid()} ${randomUUID()}\n`;
    heldBy(0, x);
    const marker = `${lock}.takeover-${x.split(" ")[1]!.trim()}`;
    const cOwner = `${c.pid} ${randomUUID()}\n`;
    let read = 0;
    let bothRead!: () => void;
    const reached = new Promise<void>((r) => { bothRead = r; });
    let goB!: () => void;
    let goD!: () => void;
    const gateB = new Promise<void>((r) => { goB = r; });
    const gateD = new Promise<void>((r) => { goD = r; });
    const call = (gate: Promise<void>) => {
      let t = 0;
      let first = true;
      return withMissionLock(async () => "ran", {
        path: lock, waitMs: 1_000, now: () => t, sleep: async () => { t += 300; },
        beforeTakeover: async () => { if (first) { first = false; if (++read === 2) bothRead(); await gate; } },
      });
    };
    const b = call(gateB);
    const d = call(gateD);
    await reached;
    rmSync(lock, { recursive: true });
    mkdirSync(marker);
    writeFileSync(join(marker, "owner"), `${deadPid()} ${randomUUID()}\n`);
    heldBy(c.pid!, cOwner);
    goB();
    await assert.rejects(b, /busy/);
    goD();
    await assert.rejects(d, /busy/);
    assert.equal(readFileSync(join(lock, "owner"), "utf8"), cOwner);
  } finally {
    c.kill();
  }
});
