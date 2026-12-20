# Build the desktop app on a Mac

This guide builds the OpenKnowledge desktop app from this repository on a Mac with Apple silicon. The build is the self build of upstream, `OpenKnowledge-OSS`, with the telemetry paths of the fork removed.

## What the build is

| Item | Value |
|---|---|
| App name | `OpenKnowledge-OSS` |
| Bundle ID | `com.openknowledge.oss` |
| Data folder | `~/.openknowledge-oss` |
| Command-line tool | `openknowledge-oss` |
| Gateway port | `24821` |
| Version | `0.0.0-unknown`, for each self build. The app sends this value as its client version and sends no app version, so the minimum-version check of a cloud server skips it. This was not tested against a cloud server. |
| Updates | None. The self build has no update check. Rebuild from newer source to update. A cloud server can still refuse a client that cannot read its document format, and then sync stops. The fix is a build from newer source. |
| Signature | None. The build is unsigned and not notarized. |

The app runs beside an official OpenKnowledge install. Each app keeps its own profile and its own recent folders.

## What the fork removes

- Local diagnostics: the setting `diagnostics.record` is `false` by default. The server writes no span file and no loss-capture file. The window keeps no list of recent errors, requests and pages for a bug report.
- The Electron crash reporter of the desktop app on macOS: the app starts no crash reporter, so it writes no minidump.
- OpenTelemetry: in a packaged self build, the app and its servers get `OK_DESKTOP_DISABLE_OTLP=1` and ignore an ambient collector address. A server that you start in a terminal still follows your `OTEL_*` variables.
- Sentry, PostHog and the tracing of the app window: the app never loads them, also with a token or a switch at build time.
- The upload of a bug report: **Send report** offers an e-mail draft instead. **Create report** still writes the ZIP file on your Mac.
- Downloads for chats without a click: the app does not download the list of chat programs at the start, and it does not update a chat program at the start. A click into the chat box loads no list. A chat program keeps its installed version until you open **Preferred agents** in Settings, or start a chat with a program that the saved copy does not name. Outside that open list, the app loads no icon of a chat program from the network, and a chat program without a built-in icon shows a generic icon.

These parts stay:

- Cloud sync, after you sign in. The pages of a cloud brain go to the cloud server, and that server can record what it receives. After you sign in, the app also polls the cloud for notifications. Before you sign in, the app contacts the cloud server only after an action of yours: a click on **Sign in**, the start of a cloud function, or the opening of the menu bar menu, which checks that the server answers.
- Requests that you start: the skill catalog, the feedback form, the newsletter form, and the GitHub star count when you open **Help**.
- The picture of a skill publisher from `github.com`, when the Skills list of the sidebar shows a skill from a source with a publisher.
- The list of chat programs of the ACP registry, the file `registry/v1/latest/registry.json` of `cdn.agentclientprotocol.com`. The app downloads it when you open **Preferred agents** in Settings, at most once an hour, and when you start a chat with a program that the saved copy does not name. A chat with a program that the saved copy names uses the version of the copy, also for an install. If a chat fails because the saved copy is old, open **Preferred agents** to load a new list. It is one plain GET with no account, token or OpenKnowledge ID. The host sees your IP address. `HTTPS_PROXY` applies. The app keeps a copy in `agents/acp-registry-cache.json` under the data folder and reads that copy at the start.
- Before the first download, the chat menu names the chat programs whose command-line tool the app finds. The first chat with one of them downloads the list, and the program when it is not installed.
- Updates of chat programs after the list loads. If the list names a newer version of a chat program that you used, the app downloads it in the background, from the npm registry or from the archive address of the list.
- Local operational logs and crash records. They stay on the Mac, and none of them depends on the setting `diagnostics.record`:
  - The app log `desktop.<date>.log` and the command-line log `cli.<date>.log` under the data folder. The app log also holds the console messages of the windows. The app deletes these logs after 7 days.
  - The logs of the background process, `background-host.log` and `skill-refresh.log`.
  - The error output of each local server, `last-spawn-error.log` in `logs/brains/<brain>/`.
  - The crash record of the local server, `last-server-crash.json` in the local folder of the brain, and a crash line in the log of the brain.
  - The exit record of the local server, `last-server-exit.json` in the local folder of the brain.
  - The failed starts of a chat program, `acp-launch-failures.log` in the local folder of the brain and in the chat state folder of the brain in the data folder.
  - The crash and shutdown records of the app, `bug-report-*.json` in the app data folder.
- A machine ID in `~/.openknowledge/machine-id`, the folder of the official app. The value is a random UUID. The app and the official app write it into their lock files to recognize this Mac. No code of the app sends it over the network. A report ZIP that you create holds the server lock files, so it holds the ID. The app sends no report.

## Requirements

- macOS 26 or newer on Apple silicon.
- Full Xcode 26 or newer, from the App Store. The Command Line Tools alone are not sufficient: the package step needs `actool` to compile the app icon. Select Xcode and accept its license once, then check it. `xcodebuild -version` and `xcrun actool --version` must print 26 or newer.

  ```sh
  sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
  sudo xcodebuild -license accept
  xcodebuild -version
  xcrun actool --version
  ```

- `pkg-config` and `xz`, for the native rebuild during `pnpm install`. With Homebrew: `brew install pkg-config xz`.
- Git, Node.js 24 and rustup. Use rustup, not a `rust` from Homebrew. pnpm downloads the Node.js version of `.node-version` for its commands, and rustup installs the Rust release of `rust-toolchain.toml` at the first build.
- pnpm 12 or newer. Corepack of Node.js 24 provides it. Run `corepack enable pnpm` once. If the command fails with a permission error, run `corepack enable --install-directory ~/.local/bin pnpm` and put that folder on your `PATH`. In the clone, `pnpm --version` then prints the version of the `packageManager` field.
- About 13 GB of free disk space, apart from Xcode: 5 GB for the clone and 7 GB for the caches. The build fills the caches of pnpm, Corepack, Electron, electron-builder, Cargo, rustup and SwiftPM, and `~/.electron-gyp` and `~/.npm/_prebuilds`, in your home folder. The first build needs network access.

## Steps

Run the commands in zsh. Replace `<release tag>` with the tag of the release.

1. Clone the release.

   ```sh
   git clone --branch <release tag> https://github.com/<organization>/<repository>.git openknowledge
   cd openknowledge
   ```

2. Install the dependencies. The command must end with no error.

   ```sh
   pnpm install --frozen-lockfile
   ```

   Run the next steps in a shell with no `VITE_*`, `SENTRY_*` or `OTEL_*` variable. The build reads them, and with a Sentry token it uploads source maps to Sentry. This command must print nothing:

   ```sh
   env | grep -E '^(VITE_|SENTRY_|OTEL_)'
   ```

3. Build the packages that the desktop app needs.

   ```sh
   pnpm exec turbo run build --filter='@inkeep/open-knowledge-desktop^...'
   ```

4. Build the app. `OK_CLOUD_ORIGIN` sets the origin of the cloud server that the app signs in to. Replace `https://cloud.example.com` with that origin. The sections "Use the packaged app" and "Test an official build" of [`CONTRIBUTING.md`](../../CONTRIBUTING.md#use-the-packaged-app) give the address of the official cloud. Without the variable, you choose a server at launch, as the section ["Package OpenKnowledge-OSS"](../../CONTRIBUTING.md#package-openknowledge-oss) describes.

   ```sh
   OK_CLOUD_ORIGIN=https://cloud.example.com pnpm --dir packages/desktop run build:mac:unsigned
   ```

   The command writes `packages/desktop/dist-desktop/mac-arm64/OpenKnowledge-OSS.app`, a DMG file and a ZIP file.

5. Quit an open `OpenKnowledge-OSS` from its menu bar icon. If the icon is hidden, first turn on **Show icon in the menu bar** under **Startup and background** in Settings. Then copy the app to `/Applications`. Without that quit, the new app replaces the background process at its start, but the old menu bar app and the running local servers keep the old files, and the menu bar icon stays hidden. Quit from the menu bar icon, or log out, to end them.

   ```sh
   ditto packages/desktop/dist-desktop/mac-arm64/OpenKnowledge-OSS.app /Applications/OpenKnowledge-OSS.app
   ```

6. Open the app from `/Applications`. A build on the same Mac has no quarantine mark, so macOS opens it without a warning.

   At the first start, the dialog **Let's get set up.** offers four items. The command, the skill and **Add menu bar icon and start at login** start checked. **Add the OpenKnowledge MCP server** starts unchecked. **Finish setup** applies the checked items:

   - The command item adds a block to `~/.zshrc` and `~/.zprofile`, and creates `~/.openknowledge-oss/env.sh` and `~/.openknowledge-oss/bin/openknowledge-oss`.
   - The skill item copies the skill into the skill folders that the dialog lists.
   - The MCP item adds an entry to the configuration of each AI tool that the app finds.
   - The background item turns on the menu bar icon and start at login. A background process then keeps running after you quit the window, while the menu bar app runs. The menu bar app starts it again when it ends.

   Clear an item that you do not want, or click **Skip for now**.

## Check the build

1. Read the bundle ID and the build manifest of the installed app. The bundle ID must be `com.openknowledge.oss`. In the manifest, `slot` must be `oss` and `updates` must be `self-managed`.

   ```sh
   plutil -p /Applications/OpenKnowledge-OSS.app/Contents/Info.plist | grep CFBundleIdentifier
   cat /Applications/OpenKnowledge-OSS.app/Contents/Resources/desktop-build.json
   ```

2. Open a local folder, then check that no brain has a diagnostics file. The folder `logs/brains/` can exist and can hold `last-spawn-error.log`. This command must print nothing, also when the folder does not exist:

   ```sh
   print -rC1 -- ~/.openknowledge-oss/logs/brains/*/(spans|server|loss)-*.jsonl(N)
   ```

   A crash of the local server writes a crash line into `server-current.jsonl` also while recording is off. After a crash, the command can print that file. Each line of the file must then hold `"name":"crash"`.
