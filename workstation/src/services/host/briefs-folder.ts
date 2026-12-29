// T-211.1 (critical file: it writes the inventory of this machine, hosts.json): the briefs folder of a host, set from the console's picker. It writes `briefs.folder` of the one host and nothing
// else: the set, as it is, stays (`forge project` and `forge attach` are the other writers of it). A host with no briefs record yet takes the set a folder name gives, as `forge briefs push` does.
import { basename } from "node:path";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { isSetName } from "../../../../shared/src/ticket/brief-links.ts";
import { loadHosts, saveHost } from "./state.ts";

export function setBriefsFolder(hostName: string, folder: string): void {
  if (!folder.startsWith("/")) throw new ForgeError("the briefs folder is an absolute path");
  const host = loadHosts().find((h) => h.name === hostName);
  if (!host) throw new ForgeError(`no host ${hostName} on this machine`);
  const set = host.briefs?.set ?? basename(folder).toLowerCase();
  if (!isSetName(set)) throw new ForgeError("the folder's name is not a brief set name (lower-case words and dashes)");
  saveHost({ ...host, briefs: { folder, set } });
}
