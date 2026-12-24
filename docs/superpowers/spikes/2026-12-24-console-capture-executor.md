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
