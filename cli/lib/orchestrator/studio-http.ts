const MAX_RESPONSE = 1024 * 1024;
const MAX_RETRY_SECONDS = 3_600;

export class StudioError extends Error {
  status: number;
  retryAfterMs: number;
  kind: "other" | "network" | "oversize" | "scope";
  method?: "POST" | "PATCH";
  constructor(message: string, status = 0, retryAfterMs = 0, kind: StudioError["kind"] = "other") {
    super(message);
    this.status = status;
    this.kind = kind;
    this.retryAfterMs = retryAfterMs;
  }
}

export type Obj = Record<string, unknown>;
export const object = (v: unknown): Obj => typeof v === "object" && v !== null && !Array.isArray(v) ? v as Obj : {};

async function readJson(response: Response, limit: number): Promise<Obj> {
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
      throw new StudioError("Studio response exceeds 1 MiB.", 0, 0, "oversize");
    }
    chunks.push(value);
  }
  try {
    return object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))));
  } catch {
    throw new StudioError("unreadable Studio response.");
  }
}

export async function studioRequest(url: URL, token: string, send: typeof fetch, signal?: AbortSignal,
  write?: { method: "POST" | "PATCH"; data: Record<string, string> }, operation = "Import"): Promise<Obj> {
  const timeout = AbortSignal.timeout(6_000);
  try {
    const response = await send(url, { redirect: "manual", headers: { authorization: `Bearer ${token}`, ...(write && { "content-type": "application/json" }) },
      ...(write && { method: write.method, body: JSON.stringify(write.data) }),
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout });
    if (!response.ok) {
      const status = response.status;
      const raw = response.headers.get("retry-after") ?? "";
      const seconds = /^[0-9]+$/.test(raw) && Number(raw) > 0 ? Math.min(Number(raw), MAX_RETRY_SECONDS) : 0;
      if (status === 403 && operation === "Publication") {
        // Seul le type public décide de la portée. Le détail distant reste privé.
        const problem = await readJson(response, 4096).catch((): Obj => ({}));
        if (typeof problem.type === "string" && problem.type.endsWith("/insufficient_scope"))
          throw new StudioError("access refused. Check the token’s write scope.", status, seconds * 1000, "scope");
        throw new StudioError("access refused for this task. Check the owner’s backlog permissions.", status);
      }
      await response.body?.cancel();
      if ([301, 302, 303, 307, 308].includes(status)) {
        throw new StudioError("redirect refused. Set the final HTTPS origin in project.tickets.studio.", status);
      }
      if (status === 429) {
        const wait = operation === "Publication" ? Math.max(20, seconds) : seconds || 60;
        throw new StudioError(`rate limit reached. ${operation} will retry in ${wait} seconds.`, status, wait * 1000);
      }
      if (status === 401) throw new StudioError("token refused or expired. Replace the credential and run forge team up.", status, operation === "Publication" ? seconds * 1000 : 0);
      if (status === 403) throw new StudioError("access refused. Check the token owner's backlog permissions.", status);
      if (status === 404) throw new StudioError("not found or inaccessible. Check the backlog and item keys.", status);
      throw new StudioError(`Studio returned HTTP ${status}. ${operation} will retry.`, status);
    }
    return await readJson(response, MAX_RESPONSE);
  } catch (error) {
    const issue = error instanceof StudioError ? error
      : new StudioError("could not reach the Studio. Check the HTTPS origin and network access.", 0, 0, "network");
    issue.method = write?.method;
    throw issue;
  }
}
