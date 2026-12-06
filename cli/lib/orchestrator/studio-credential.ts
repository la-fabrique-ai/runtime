import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { dirname } from "node:path";

// Vérifier le descripteur effectivement lu, même si le chemin est remplacé.
// O_NONBLOCK permet aussi de refuser un FIFO sans attendre son écrivain.
export function readStudioCredential(path: string): string {
  try {
    const parent = lstatSync(dirname(path));
    if (!parent.isDirectory() || parent.uid !== process.getuid!() || (parent.mode & 0o777) !== 0o700) throw new Error();
  } catch {
    throw new Error("project.tickets.studio.credential requires a private directory owned by the current user (mode 0700).");
  }
  let fd: number | undefined;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid!() || (stat.mode & 0o077) !== 0 || stat.size > 4096) throw new Error();
    const bytes = Buffer.alloc(4097);
    const count = readSync(fd, bytes, 0, bytes.length, 0);
    const token = bytes.subarray(0, count).toString("utf8").replace(/\r?\n$/, "");
    if (count !== stat.size || !/^[\x21-\x7e]+$/.test(token)) throw new Error();
    return token;
  } catch {
    throw new Error("project.tickets.studio.credential must be a private, readable token file owned by the current user (mode 0600, no links).");
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
