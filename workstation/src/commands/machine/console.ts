// `forge console`, and « Open the console » at the home of the loop: the console forge init set up
// (workstation/src/services/herdr/console.ts), opened as forge init and forge start open it. Not set up: how to.
import type { Context } from "../../../../shared/src/system/context.ts";
import { consoleDir, consoleReady, consoleSupported, herdrAppHint, openConsole } from "../../services/herdr/console.ts";

export type ConsoleDeps = { ready(): boolean; open(): string; platform: NodeJS.Platform };
const real: ConsoleDeps = { ready: () => consoleReady(), open: () => openConsole(), platform: process.platform };

export async function cmdConsole(ctx: Context, deps: ConsoleDeps = real): Promise<number> {
  if (!deps.ready()) {
    ctx.err(consoleSupported(deps.platform)
      ? `No console set up in ${consoleDir()}: forge init sets it up (it needs ${herdrAppHint(deps.platform)}: https://herdr.dev).`
      : "The console is a Herdr App installation on macOS or Linux: forge init sets it up there.");
    return 1;
  }
  ctx.out(`Console: opening (the app's output: ${deps.open()}).`);
  return 0;
}
