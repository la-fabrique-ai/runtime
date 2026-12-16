// Le navigateur de l'aperçu (spec 2026-12-14-host-preview-design.md, §8) : la page que le code des agents sert
// s'ouvre dans un Chrome (ou Chromium, Brave, Edge) au profil neuf, dans un dossier privé jetable, effacé quand
// l'aperçu s'arrête. Aucun cookie, stockage, cache, extension ni permission de l'humain ; rien de la console
// (son navigateur, terminal-browser, partage un seul profil entre toutes ses fenêtres et n'en a pas d'autre).
import { spawn } from "node:child_process";
import { accessSync, constants, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";

const MAC_APPS = [
  "Google Chrome.app/Contents/MacOS/Google Chrome",
  "Chromium.app/Contents/MacOS/Chromium",
  "Brave Browser.app/Contents/MacOS/Brave Browser",
  "Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
];
const LINUX_BINS = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "brave-browser", "microsoft-edge"];

const runnable = (path: string): boolean => {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** The first Chromium-family browser of this machine, or null. */
export function findChrome(env: NodeJS.ProcessEnv = process.env, platform = process.platform, can = runnable): string | null {
  const candidates = platform === "darwin"
    ? ["/Applications", join(env.HOME ?? "", "Applications")].flatMap((d) => MAC_APPS.map((a) => join(d, a)))
    // Seulement des dossiers absolus : un « . » du PATH lancerait un exécutable du dossier courant.
    : (env.PATH ?? "").split(delimiter).filter((d) => isAbsolute(d)).flatMap((d) => LINUX_BINS.map((b) => join(d, b)));
  return candidates.find(can) ?? null;
}

/** Chrome's arguments: a profile of its own in `dir`, nothing synced, no extension, every permission prompt denied. */
export function chromeArgs(dir: string, url: string, platform = process.platform): string[] {
  return [
    `--user-data-dir=${dir}`,
    "--no-first-run", "--no-default-browser-check", "--disable-sync", "--disable-extensions",
    "--disable-background-networking", "--deny-permission-prompts",
    // Le trousseau de l'humain n'est pas touché : les secrets du profil restent dans le profil jetable.
    ...(platform === "darwin" ? ["--use-mock-keychain"] : ["--password-store=basic"]),
    "--new-window", url,
  ];
}

const PREFIX = "forge-preview-browser-";

/** Deletes the throwaway profiles that a preview ended without its cleanup left (named by their process). */
export function sweepProfiles(dir = tmpdir(), alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } }): void {
  for (const name of readdirSync(dir)) {
    const m = new RegExp(`^${PREFIX}([1-9][0-9]*)-`).exec(name);
    if (!m || alive(Number(m[1]))) continue;
    // Un profil qui ne s'efface pas (un fichier tenu) n'arrête pas l'aperçu : le prochain balayage réessaie.
    try { rmSync(join(dir, name), { recursive: true, force: true, maxRetries: 3 }); } catch { /* plus tard */ }
  }
}

// Les téléchargements restent dans le profil (Chrome les mettrait dans ~/Downloads), et chacun demande.
function preferences(profile: string): void {
  const downloads = join(profile, "Downloads");
  mkdirSync(join(profile, "Default"), { recursive: true, mode: 0o700 });
  writeFileSync(join(profile, "Default", "Preferences"), JSON.stringify({
    download: { default_directory: downloads, prompt_for_download: true, directory_upgrade: true },
    savefile: { default_directory: downloads },
  }), { mode: 0o600 });
}

export type IsolatedBrowser = { profile: string; close(): Promise<void> };

/** Opens `url` in a throwaway profile; close() ends that browser and deletes its profile. Null without a browser. */
export function openIsolated(url: string, say: (line: string) => void, binary: string | null = findChrome()): IsolatedBrowser | null {
  if (binary === null) {
    say(`No Chrome, Chromium, Brave or Edge found: open ${url} in a private window yourself.`);
    return null;
  }
  // mkdtemp : un dossier neuf, 0700, que personne d'autre n'a vu.
  const profile = mkdtempSync(join(tmpdir(), `${PREFIX}${process.pid}-`));
  preferences(profile);
  const child = spawn(binary, chromeArgs(profile, url), { stdio: "ignore" });
  let exited = false;
  const gone = new Promise<void>((resolve) => {
    child.on("error", () => { exited = true; resolve(); });
    child.on("exit", () => { exited = true; resolve(); });
  });
  child.on("error", () => say(`Could not start ${binary}: open ${url} in a private window yourself.`));
  return {
    profile,
    async close() {
      if (!exited) child.kill("SIGTERM");
      await Promise.race([gone, new Promise((r) => setTimeout(r, 5000).unref())]);
      if (!exited) child.kill("SIGKILL");
      try {
        rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        say(`The preview's browser profile could not be deleted yet: the next forge preview deletes it (${profile}).`);
      }
    },
  };
}
