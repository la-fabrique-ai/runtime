// Lima's home and download cache must live on a filesystem that supports
// copy_file_range(2). When limactl places the downloaded image it copies it
// with that syscall (containerd/continuity's fs.CopyFile), and on a filesystem
// that does not implement it the copy fails with "copy_file_range failed:
// invalid argument" — after the download, so the error looks like a download
// failure but is not one. Shared mounts (virtiofs, 9p, NFS, SMB, fuse…) and
// encrypted homes (ecryptfs) are the usual suspects: a machine whose home is
// shared from its host (a Linux VM on a Mac, a container with a bind mount) or
// encrypted hits this on the VM's first start.
// The table-driven functions are pure so the tests can feed them a fake
// /proc/mounts; only readProcMounts and realAncestor touch the machine.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";

// Filesystem types on which copy_file_range(2) returns EINVAL: shared mounts
// (virtiofs, 9p, NFS, SMB, fuse…) and encrypted homes (ecryptfs).
const NO_COPY_FILE_RANGE = new Set([
  "ecryptfs", "aufs", "virtiofs", "9p", "fuse", "fuse-overlayfs", "cifs", "smb", "smbfs", "nfs", "nfs4",
  "autofs", "sshfs", "davfs", "davfs2", "glusterfs", "ceph", "beegfs", "lustre",
]);

export type Mount = { mountPoint: string; fsType: string };

const ESCAPES: Record<string, string> = { "040": " ", "011": "\t", "012": "\n", "134": "\\" };

// /proc/mounts lines: "device mountPoint fsType options dump pass"; the mount
// point escapes space, tab, newline and backslash as \040 \011 \012 \134.
export function parseProcMounts(text: string): Mount[] {
  const out: Mount[] = [];
  for (const line of text.split("\n")) {
    const f = line.split(" ");
    if (f.length < 3 || f[1] === "") continue;
    out.push({ mountPoint: f[1].replace(/\\(\d{3})/g, (m, o: string) => ESCAPES[o] ?? m), fsType: f[2] });
  }
  return out;
}

// The filesystem type of `path` according to the mount table: the longest
// mount point that contains it. Pure: no existence check, "/" always matches.
export function fsTypeAt(path: string, mounts: Mount[]): string | null {
  const p = resolve(path);
  let best: Mount | null = null;
  for (const m of mounts) {
    const mp = m.mountPoint !== "/" && m.mountPoint.endsWith("/") ? m.mountPoint.slice(0, -1) : m.mountPoint;
    if (p === mp || p.startsWith(mp === "/" ? "/" : `${mp}/`)) {
      if (best === null || mp.length > best.mountPoint.length) best = { mountPoint: mp, fsType: m.fsType };
    }
  }
  return best?.fsType ?? null;
}

// An unknown type counts as fine: only a known-bad one blocks.
export function copyFileRangeSupported(fsType: string | null): boolean {
  return fsType === null || !NO_COPY_FILE_RANGE.has(fsType);
}

// /proc/mounts on Linux; null anywhere else or when unreadable (then no probe).
export function readProcMounts(): string | null {
  if (process.platform !== "linux") return null;
  try {
    return readFileSync("/proc/mounts", "utf8");
  } catch {
    return null;
  }
}

// The nearest existing ancestor of `path`, symlinks resolved, so that a Lima
// home not created yet is probed where it will be created.
export function realAncestor(path: string): string {
  let p = resolve(path);
  while (!existsSync(p)) {
    const parent = dirname(p);
    if (parent === p) return p;
    p = parent;
  }
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
}
