# Console capture in an executor: what is established before any trial (T-168.2)

Date: 2026-12-24. Nothing was downloaded or installed to write this. Sources are named per line.

## What the executor has (read in this VM)

- Architecture: `x86_64` (`uname -m`). The host decides it; an arm64 executor is possible for another project.
- Network: open outside private ranges (no strict mode on a VM). `https://herdr.dev` answers 200 from here.
- Display: none. `DISPLAY` and `WAYLAND_DISPLAY` are empty; no `Xvfb`, no Wayland compositor package (`dpkg -l`).
- Vulkan: the loader (`libvulkan1`) and `mesa-vulkan-drivers` are installed, with ICD files under `/usr/share/vulkan/icd.d/`, `lvp_icd.json` (software Vulkan) among them. The VM has a virtio GPU node (`/dev/dri/card1`, `renderD128`). Whether Herdr App's renderer accepts them is not known: untested.
- The spec expected Vulkan to be absent from the VM image; the image of this VM does carry the Mesa drivers.

## Where Herdr App would come from

- Site: `https://herdr.dev` ("A native app for running coding agents"); Linux x86_64 and arm64.
- Install: `curl -fsSL https://releases.herdr.dev/app/install.sh | sh`. Read as data (not run): it fetches `https://releases.herdr.dev/app/latest.json`, takes the archive for `linux-x86_64` or `linux-aarch64`, checks its SHA-256 against the manifest (same server: catches corruption, not a hostile manifest), installs under `~/.local/share/herdr-app` with links in `~/.local/bin`, uses no sudo and no system package, and pipes `https://releases.herdr.dev/core/install.sh` into `sh` without checksum when no `herdr-core` is present (the `hc` is already in the executors' image, so it would not run, to confirm).
- Licence: Apache-2.0, "The app, herdr-core and Herdr TUI are open source under Apache 2.0" (herdr.dev); repository `https://github.com/herdrdev/herdr-app`, licence shown as Apache-2.0 (the LICENSE text itself could not be quoted from the page).
- Network exit: `releases.herdr.dev` and `herdr.dev` over HTTPS, from the VM; no proxy.

## What is not established

- README of the repository: "Linux needs a desktop session and a working Vulkan driver." Headless operation, `herdr-app check` and `herdr-app shot` are not described in the pages read (the repo's own docs and the brief, from macOS 0.1.21, are the only sources for `check`/`shot`).
- Whether a virtual display (Xvfb) or a headless compositor plus Mesa lavapipe is enough, and whether `shot` records a window with no GPU: only a trial tells. A trial needs a program installed (Herdr App, and a virtual display from apt), hence the question.

## How a capture could reach the human (no transport is built here)

1. Committed on the branch at an agreed place (for example `docs/console-shots/<ticket>/<screen>-<state>.png`): it travels with the branch, is seen in the review and the PR; costs repository weight (an image per change) and needs a rule to prune.
2. A new field of the QA dossier (an image attached to the report): nothing to prune and not in the repo; needs a contract change (connector/host work), so a separate ticket.
3. Neither for now: the QA says in "What was verified" that it took a capture, of which screen and state, and that the image is not attached.

## Sample states reachable without a click (to confirm after the trial)

The layout and the shared folder fix: the start page, the tab, the open ticket. A state that needs a click (a menu, a confirmation, a text typed) is not reachable.

## The trial (after the human's answer, 2026-12-25)

The human allowed the install from `herdr.dev` (x86_64, Apache-2.0: the `LICENSE` shipped in the archive is the Apache License 2.0) and the apt packages for a virtual display. Result: **it works.** In this VM executor (Ubuntu, x86_64, no display, Mesa lavapipe) Herdr App 0.1.21 starts on a virtual display (`xvfb-run`, Xvfb 21.1) and `herdr-app shot <file.png>` writes the window frame.

What was installed, in order:
1. `sudo apt-get install -y xvfb` (as root). Pulled in `xfonts-base`, `xfonts-utils`, `xfonts-encodings`, `xserver-common`, `x11-xkb-utils`, `libxfont2`, `libfontenc1`, `libunwind8`; `xauth` was there already.
2. `curl -fsSL https://releases.herdr.dev/app/install.sh | sh` (as the agent). It downloaded `https://releases.herdr.dev/app/0.1.21/herdr-app-linux-x86_64.tar.gz` (the manifest `https://releases.herdr.dev/app/latest.json` names it, with its SHA-256) into `~/.local/share/herdr-app` (`herdr-app` 98 MB, `LICENSE`, `THIRD-PARTY-NOTICES`, an svg) and linked `~/.local/bin/herdr-app`. `herdr-core` was already there (`/usr/local/bin`), so the second installer did not run.
3. `export PATH="$HOME/.local/bin:$PATH"`.

No GPU was used: the renderer picked a Vulkan device by itself (`lavapipe`, software); the log line `TU: error … failed to open device /dev/dri/renderD128 (VK_ERROR_INCOMPATIBLE_DRIVER)` is the loader trying the Freedreno driver on the virtio node and moving on. `Found no xinput mouse pointers` and `org.freedesktop.portal.Desktop … ServiceUnknown` are logged and harmless.

What a capture is: `herdr-app shot <file.png>` writes where it is told (default `herdr-shot.png` in the current folder), prints the path, takes 0.04 s, writes a 1280×820 RGBA PNG of 250–370 KB. The window opens at that size whatever the Xvfb screen (1440×900). The app takes about 5 s to start and answer `herdr-app status`; the whole command (install of the test console, start, wait for the engine's reads, capture, clean-up) takes 6.5–7.5 s.

What had to be set to make it work, and what failed first:
- The app attaches to **the terminal core already running for the user** (`herdr-core`, socket under `XDG_RUNTIME_DIR`, found also through `HC_*` variables of the session): started from the executor's own shell it showed that shell's terminals. A separate core needs `XDG_RUNTIME_DIR` (mode 700) and `HOME` of its own **and** an environment without the `HC_*` variables (`env -i`); with `XDG_RUNTIME_DIR` alone, or with `HC_SOCKET`, the app said "the core listens at …, but this shell looks at …" and `status` answered "the window did not answer".
- `env -i` also drops `XAUTHORITY`, which `xvfb-run` sets: without it the app panicked with "failed to connect to X server" (`Authorization required`). `shot.sh` passes `DISPLAY`, `WAYLAND_DISPLAY` and `XAUTHORITY` through.
- The first-run welcome of the app covers the screen: `herdr-app do overlay.close` answers ok and does nothing; setting `"frame.welcomed": "skipped"` in `shared.json` before the start does it.
- `herdr-app check` renders the module once with **no props**: the bar (`screen/bar/main.ts`) destructured `props()` and failed with "Cannot convert undefined or null to object"; `props() ?? {}` fixes it. With that, `check-module.sh` passes on the screen and the bar with the real app, and fails on a broken import with "cannot resolve module `./missing.js`".
- A toast "Updated to 0.1.21" shows at the first start of a home (the app compares its version with `update-notes.json`); it is in the captures and is the app's, not the screen's.

States reachable without a click: those `shared.json` fixes before the start. Two were captured: `issues` (the Issues page with three sample tickets in two groups, the side menu with the project) and `start` (the page the real console opens on: "Ouverture du Pilote…" waiting for a Pilot terminal; the test console has none). Not reachable: a ticket open, any other page of the side menu, a dialog, a typed text, a hover. `herdr-app do` has no command that clicks inside a mod (the list: spaces, tabs, panes, layouts, terminals, overlays, app), and the screen ignores a `console.command` older than its start on purpose.

### What the follow-up (captures carried by the QA dossier) needs
- Where `shot` writes: the path argument; `shot.sh` puts the PNG in a folder it is given or a new temporary one, and prints the path.
- Size and format: PNG, 1280×820, 250–370 KB each (flat UI compresses well; a few states are about 1 MB at most).
- Duration: ~7 s per state with a start each time; one app start could take several states only if a state could be changed without a click (it cannot today).
- Headless: yes, with `xvfb-run` and software Vulkan; nothing needs a GPU or a seat.
- The images kept on a separate ref are a transport to build: the container is released at the end of the mission, so a path to the host (host work, a field in the dossier) is a contract change.
