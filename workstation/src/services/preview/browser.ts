// Le navigateur de l'aperçu (spec 2026-12-14-host-preview-design.md, §8) : la page que le code des agents sert
// s'ouvre dans un Chrome (ou Chromium, Brave, Edge) au profil neuf, dans un dossier privé jetable, effacé quand
// l'aperçu s'arrête. Aucun cookie, stockage, cache, extension ni permission de l'humain ; rien de la console
// (son navigateur, terminal-browser, partage un seul profil entre toutes ses fenêtres et n'en a pas d'autre).
import { spawn } from "node:child_process";
import { accessSync, constants, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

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
    : (env.PATH ?? "").split(delimiter).filter((d) => d !== "").flatMap((d) => LINUX_BINS.map((b) => join(d, b)));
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

export type IsolatedBrowser = { profile: string; close(): Promise<void> };

/** Opens `url` in a throwaway profile; close() ends that browser and deletes its profile. Null without a browser. */
export function openIsolated(url: string, say: (line: string) => void, binary: string | null = findChrome()): IsolatedBrowser | null {
  if (binary === null) {
    say(`No Chrome, Chromium, Brave or Edge found: open ${url} in a private window yourself.`);
    return null;
  }
  // mkdtemp : un dossier neuf, 0700, que personne d'autre n'a vu.
  const profile = mkdtempSync(join(tmpdir(), "forge-preview-browser-"));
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
      rmSync(profile, { recursive: true, force: true });
    },
  };
}
