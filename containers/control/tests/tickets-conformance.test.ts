// The connector conformance suite (tests/lib/connector-conformance.ts), three
// times: on the Markdown base itself; on the same base through the adapter
// protocol, containers/control/src/markdown-adapter.ts run by execAdapter as forge would run an
// adapter; and on an external adapter when FORGE_ADAPTER names one.
//
//   FORGE_ADAPTER="/path/to/adapter --flag" [FORGE_ADAPTER_CREDENTIAL_FILE=/path/to/file] \
//     node --test tests/tickets-conformance.test.ts
//
// FORGE_ADAPTER is the adapter's argv, split on spaces. The suite creates
// tickets it never deletes: point the adapter at a test space.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext } from "../../../shared/src/system/context.ts";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import { execAdapter } from "../src/tickets/adapter-protocol.ts";
import { conformance } from "./lib/connector-conformance.ts";

const fresh = () => mkdtempSync(join(tmpdir(), "forge-conformance-"));

conformance("Markdown base", () => openMarkdownBase(fresh()));

// One base for the whole run, as an adapter's ticket space would be.
const served = fresh();
const ADAPTER = join(import.meta.dirname, "..", "src", "markdown-adapter.ts");
conformance("containers/control/src/markdown-adapter.ts through execAdapter", () =>
  execAdapter(createContext(), { argv: [process.execPath, ADAPTER, served] }));

const external = process.env.FORGE_ADAPTER?.split(" ").filter((a) => a !== "") ?? [];
const credentialFile = process.env.FORGE_ADAPTER_CREDENTIAL_FILE;
conformance(`external adapter ${external[0] ?? ""}`.trim(),
  () => execAdapter(createContext(), { argv: external, ...(credentialFile ? { credentialFile } : {}) }),
  { skip: external.length === 0 && "set FORGE_ADAPTER to the adapter's argv to run the suite on it" });
