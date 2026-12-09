// Ce que forge preview (le bouton Voir de la console) sait d'un projet : s'il
// est web, le script qui le lance, son gestionnaire de paquets, et l'adresse
// locale que son serveur écrit en démarrant. Rien ici ne lance quoi que ce soit.

// Ce qui fait d'un package.json un projet web : un framework, un bundler ou un
// serveur HTTP parmi ses dépendances.
const WEB = [
  "next", "vite", "nuxt", "astro", "@sveltejs/kit", "react-scripts", "@remix-run/dev", "@react-router/dev", "gatsby",
  "@angular/core", "@vue/cli-service", "parcel", "webpack-dev-server", "express", "fastify", "koa", "hono", "@nestjs/core",
];

/**
 * How a project shows itself in a browser, from its package.json and the files at its root: its `dev` (else `start`)
 * script when it has a web framework or an index.html; a plain static server for an index.html without a script;
 * null when it is not a web project.
 */
export type WebRun = { script: "dev" | "start" } | { static: true };
export function webRun(packageJson: string | null, files: readonly string[]): WebRun | null {
  const page = files.includes("index.html");
  let p: Record<string, unknown> = {};
  if (packageJson !== null) {
    try {
      const parsed: unknown = JSON.parse(packageJson);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) p = parsed as Record<string, unknown>;
    } catch { /* an unreadable package.json counts as none */ }
  }
  const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});
  const deps = { ...record(p.dependencies), ...record(p.devDependencies) };
  const scripts = record(p.scripts);
  const script = typeof scripts.dev === "string" ? "dev" : typeof scripts.start === "string" ? "start" : null;
  if (script !== null && (page || WEB.some((name) => name in deps))) return { script };
  return page ? { static: true } : null;
}

/** The package manager a project's lockfile names; npm without one. */
export function packageManager(files: readonly string[]): "pnpm" | "yarn" | "bun" | "npm" {
  if (files.includes("pnpm-lock.yaml")) return "pnpm";
  if (files.includes("yarn.lock")) return "yarn";
  if (files.includes("bun.lockb") || files.includes("bun.lock")) return "bun";
  return "npm";
}

// Les couleurs d'un terminal, qu'un serveur met souvent autour de son adresse.
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const LOCAL = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::\d{1,5})?(?:\/[^\s'")]*)?/;

/** The first local address a server printed, for this machine's browser (0.0.0.0 and [::] are localhost); null when none yet. */
export function localUrl(output: string): string | null {
  const found = LOCAL.exec(output.replace(ANSI, ""))?.[0];
  return found ? found.replace(/\/\/(?:0\.0\.0\.0|\[::\])/, "//localhost") : null;
}
