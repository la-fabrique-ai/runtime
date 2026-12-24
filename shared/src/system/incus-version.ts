// Which Incus releases forge runs on. forge-proxy is made in every project, and a container's only way out
// is through it: the releases where a failed NIC filter update can leave a NIC unfiltered cannot hold that.
// Read by the host (forge setup refuses before it creates anything) and by the workstation (forge update
// refuses before it deploys), so the rule and its wording live here.

/** 7.0.2 or later on the 7.0 LTS line, or 7.5.0 or later. */
export function incusSupported(version: string): boolean {
  const m = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(version);
  if (!m) return false;
  const [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
  if (major > 7) return true;
  if (major < 7) return false;
  return minor >= 5 || (minor === 0 && patch >= 2);
}

/**
 * Why an Incus is refused, with what is asked and the way out; null when it is supported.
 * `forge install` (the host playbook) pulls Incus from the Zabbly lts-7.0 channel: that gives 7.0.2 or later
 * to a 7.0.0, 7.0.1 or 6.x host, and nothing newer, so a 7.1 to 7.4 host has no command that installs the
 * right version and is told so.
 */
export function incusRefusal(version: string): string | null {
  if (incusSupported(version)) return null;
  const need = "forge needs Incus 7.0.2 or later on the 7.0 LTS line, or 7.5.0 or later: earlier releases can " +
    "leave a NIC unfiltered when a filter update fails, and every container's only way out is forge-proxy.";
  const m = /^(\d+)\.(\d+)/.exec(version);
  if (m === null) {
    return `${need} This host's Incus version could not be read (got ${JSON.stringify(version)}): check that Incus runs, then try again.`;
  }
  if (Number(m[1]) === 7 && Number(m[2]) >= 1 && Number(m[2]) <= 4) {
    return `${need} This host runs ${version}, and no command installs the right version: forge install follows the ` +
      "lts-7.0 channel, which never reaches 7.5. Install Incus 7.5.0 or later by hand (Zabbly's stable channel), " +
      "or use a host on 7.0.2 or later of the 7.0 line.";
  }
  return `${need} This host runs ${version}: run forge install on the computer that installed it ` +
    "(it moves Incus to the lts-7.0 channel's latest release), then forge setup. Nothing was changed.";
}
