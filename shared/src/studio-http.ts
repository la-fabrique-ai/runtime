// Le client HTTP du Studio et la lecture de son jeton (provisoire : le pont deviendra un connecteur).
// readStudioCredential tourne sur l'hôte (vérifier le fichier avant de le pousser) et dans le contrôle
// (le lire) : il est ici, partagé (design des sous-projets, §5).
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { dirname } from "node:path";

const MAX_RESPONSE = 1024 * 1024;
const JSON_MS = 6_000;
// Un fichier du Studio pèse 4 Mio au plus : une borne à part, pour lui seul.
const BYTES_MS = 30_000;
const MAX_RETRY_SECONDS = 3_600;

export class StudioError extends Error {
  status: number;
  retryAfterMs: number;
  kind: "other" | "network" | "oversize" | "scope";
  method?: "POST" | "PATCH" | "DELETE";
  constructor(message: string, status = 0, retryAfterMs = 0, kind: StudioError["kind"] = "other") {
    super(message);
    this.status = status;
    this.kind = kind;
    this.retryAfterMs = retryAfterMs;
  }
}

export type Obj = Record<string, unknown>;
export const object = (v: unknown): Obj => typeof v === "object" && v !== null && !Array.isArray(v) ? v as Obj : {};

async function readBody(response: Response, limit: number, over: string): Promise<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) throw new StudioError("empty Studio response.");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.length;
    if (bytes > limit) {
      await reader.cancel();
      throw new StudioError(over, 0, 0, "oversize");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export async function readJson(response: Response, limit: number): Promise<Obj> {
  const bytes = await readBody(response, limit, "Studio response exceeds 1 MiB.");
  try {
    return object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  } catch {
    throw new StudioError("unreadable Studio response.");
  }
}

type StudioWrite = { method: "POST" | "PATCH" | "DELETE"; data?: Record<string, unknown> };

export const studioRequest = (url: URL, token: string, send: typeof fetch, signal?: AbortSignal,
  write?: StudioWrite, operation = "Import"): Promise<Obj> =>
  request(url, token, send, JSON_MS, (response) => readJson(response, MAX_RESPONSE), signal, write, operation);

// Les octets d'un fichier, `size` au plus : la lecture s'arrête au premier octet de trop, quoi que la réponse annonce.
// Ce qu'ils sont (la taille exacte, l'empreinte, le type) est à vérifier par l'appelant (ticket/brief-files.ts).
export const studioBytes = (url: URL, token: string, send: typeof fetch, size: number, signal?: AbortSignal, operation = "Import"): Promise<Buffer> =>
  request(url, token, send, BYTES_MS, (response) => readBody(response, size, `the file is over its announced ${size} bytes.`), signal, undefined, operation);

async function request<T>(url: URL, token: string, send: typeof fetch, timeoutMs: number, read: (response: Response) => Promise<T>,
  signal: AbortSignal | undefined, write: StudioWrite | undefined, operation: string): Promise<T> {
  const timeout = AbortSignal.timeout(timeoutMs);
  try {
    const body = write?.data === undefined ? undefined : JSON.stringify(write.data);
    const response = await send(url, { redirect: "manual", headers: { authorization: `Bearer ${token}`, ...(body !== undefined && { "content-type": "application/json" }) },
      ...(write && { method: write.method, ...(body !== undefined && { body }) }),
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout });
    if (!response.ok) {
      const status = response.status;
      if (status === 403 && operation === "Publication") {
        // Seul le type public décide de la portée. Le détail distant reste privé.
        const problem = await readJson(response, 4096).catch((): Obj => ({}));
        if (typeof problem.type === "string" && problem.type.endsWith("/insufficient_scope"))
          throw new StudioError("access refused. Check the token’s write scope.", status, 0, "scope");
        throw new StudioError("access refused for this task. Check the owner’s backlog permissions.", status);
      }
      await response.body?.cancel();
      if ([301, 302, 303, 307, 308].includes(status)) {
        throw new StudioError("redirect refused. Set the final HTTPS origin in project.tickets.studio.", status);
      }
      if (status === 429) {
        const raw = response.headers.get("retry-after") ?? "";
        const seconds = /^[0-9]+$/.test(raw) && Number(raw) > 0 ? Math.min(Number(raw), MAX_RETRY_SECONDS) : 60;
        throw new StudioError(`rate limit reached. ${operation} will retry in ${seconds} seconds.`, status, seconds * 1000);
      }
      if (status === 401) throw new StudioError("token refused or expired. Replace the credential and run forge team up.", status);
      if (status === 403) throw new StudioError("access refused. Check the token owner's backlog permissions.", status);
      if (status === 404) throw new StudioError("not found or inaccessible. Check the backlog and item keys.", status);
      throw new StudioError(`Studio returned HTTP ${status}. ${operation} will retry.`, status);
    }
    return await read(response);
  } catch (error) {
    const issue = error instanceof StudioError ? error
      : new StudioError("could not reach the Studio. Check the HTTPS origin and network access.", 0, 0, "network");
    issue.method = write?.method;
    throw issue;
  }
}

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
