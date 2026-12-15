import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyFileRangeSupported, fsTypeAt, parseProcMounts, realAncestor } from "../src/services/install/lima-fs.ts";

test("parseProcMounts reads mount point and type, unescaping octal sequences", () => {
  const mounts = parseProcMounts("overlay / overlay rw,relatime 0 0\nnone /home/paul/My\\040Dir virtiofs rw 0 0\n\n");
  assert.deepEqual(mounts, [
    { mountPoint: "/", fsType: "overlay" },
    { mountPoint: "/home/paul/My Dir", fsType: "virtiofs" },
  ]);
});

test("fsTypeAt takes the longest containing mount point", () => {
  const mounts = parseProcMounts("overlay / overlay rw 0 0\nnone /home ext4 rw 0 0\nnone /home/paul virtiofs rw 0 0\n");
  assert.equal(fsTypeAt("/home/paul/.lima", mounts), "virtiofs");
  assert.equal(fsTypeAt("/home/paul", mounts), "virtiofs");
  assert.equal(fsTypeAt("/home/other/x", mounts), "ext4");
  assert.equal(fsTypeAt("/var/tmp", mounts), "overlay");
  assert.equal(fsTypeAt("/", mounts), "overlay");
});

test("fsTypeAt returns null for an empty table", () => {
  assert.equal(fsTypeAt("/home/paul/.lima", []), null);
});

test("copyFileRangeSupported rejects shared mounts, accepts local ones and unknown", () => {
  for (const t of ["ecryptfs", "virtiofs", "9p", "fuse", "fuse-overlayfs", "nfs", "nfs4", "cifs", "sshfs", "davfs"]) {
    assert.equal(copyFileRangeSupported(t), false, t);
  }
  for (const t of ["ext4", "xfs", "btrfs", "tmpfs", "overlay", "zfs"]) {
    assert.equal(copyFileRangeSupported(t), true, t);
  }
  assert.equal(copyFileRangeSupported(null), true);
});

test("realAncestor resolves the nearest existing ancestor", () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-fs-"));
  assert.equal(realAncestor(join(dir, "not-yet", "lima")), realpathSync(dir));
});
