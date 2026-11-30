English | [한국어](README.ko.md) | [日本語](README.ja.md) | [中文](README.zh.md) | [Español](README.es.md)

# whosup

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.png">
    <img src="assets/logo.png" alt="whosup" width="360">
  </picture>
</p>

> **Stop abandoning your agent sessions.** whosup puts every desk on one board and shows which session needs you next.

You run six, ten, fifteen coding agents in [herdr](https://herdr.dev) panes. Some are working, some finished an hour ago, one is sitting on a permission prompt you never saw. whosup calls each herdr pane a *session*, and each herdr session (or Herdr app space) a *desk*. It turns every session of every running desk into one browser page: what needs your input, what just finished, what is still running, what went quiet. Click a session and herdr jumps to it.

<p align="center">
  <img src="assets/hero.png" alt="whosup — before: terminal sessions scattered and forgotten; with whosup: one board, the next session flagged" width="900">
</p>

[Quick Start](#quick-start) • [Why whosup?](#why-whosup) • [What you see](#what-you-see) • [How it works](#how-it-works) • [Features](#features) • [Settings](#settings) • [Setup](#setup) • [Requirements](#requirements)

---

## Quick Start

### 1. Run one line

Whatever you use today, start here. Paste this line into a terminal and press Enter (macOS and Linux):

```bash
curl -fsSL https://raw.githubusercontent.com/fivetaku/whosup/main/install.sh | sh
```

The installer looks at this computer and takes one of three paths:

| What this computer has | What the installer does |
|---|---|
| herdr 0.9.0 or newer | Installs whosup as a herdr plugin. The board starts whenever herdr starts. |
| No herdr, but herdr-core: the Herdr desktop app, or another desktop app that runs its own herdr-core (such as the Ovis desktop app) | Installs whosup on its own, without herdr (the [standalone install](#standalone-install-no-herdr)). The board starts now and every time you log in. |
| Neither, and no Herdr or Ovis app either | Asks what you want to run sessions in, installs that first (no admin rights needed), then installs whosup for it. |

**When nothing to run sessions in is here yet**, the installer asks up to two questions, by number: *Desktop app* or *Terminal*, and for an app, *Herdr* or *Ovis*. The line under *Desktop app* already names the apps this computer can install (Herdr or Ovis, or the only one it can), so they show from the first question. Enter takes the choice marked `*`: Desktop app, then Herdr. Then it installs what you picked and whosup with it:

| You pick | What is installed | Where it can be installed |
|---|---|---|
| Desktop app → Herdr (Enter, Enter) | The Herdr app, with its own installer, then whosup on its own ([standalone](#standalone-install-no-herdr)) | macOS on Apple silicon; Linux on x86_64 or arm64 |
| Desktop app → Ovis | The Ovis app from its release files (about 175 MB), checked against the release's checksum and, on macOS, its signature, then whosup on its own. On macOS it goes into `~/Applications` | macOS 13 or newer (Apple silicon or Intel); Linux on x86_64 or arm64, only where the app's desktop libraries and FUSE are already there |
| Terminal | herdr, into `~/.local/bin`, then whosup as a herdr plugin | macOS and Linux |

A choice this computer cannot install is not offered (one line says why), and a question with one choice left is not asked: where the Herdr app cannot be installed, the app is Ovis, and where neither app can, herdr is installed. To pick without being asked, put `WHOSUP_ENV=herdr-app`, `ovis-app` or `herdr` in front of `sh` (see [Installer options](#installer-options)). If what you picked cannot be installed, the installer says what failed and where to get it yourself, and installs nothing of whosup. When something is already on this computer nothing of this is asked: the first two rows apply as before.

It needs Node 22.13 or newer. An older Node earlier on your PATH does not get in the way: the installer looks through the PATH and the usual install places (Homebrew, nvm, fnm) and uses the first Node that is new enough. With none, it can download a Node for whosup alone — the official Node 24 LTS build from nodejs.org, at a fixed version — into `~/.local/share/whosup/node`, leaving your system Node as it is. At a terminal it asks once ("Download whosup's own Node vX into <folder>? (Your system Node is left as it is.)"; Enter = yes); with no terminal (an agent, a script) it does so only with `WHOSUP_INSTALL_NODE=1`. The download is checked against that release's `SHASUMS256.txt`: on a mismatch or a failed download the whole install stops and nothing downloaded is left behind. Declined, `WHOSUP_INSTALL_NODE=0`, or not possible on this machine (a musl Linux, for one): nothing is installed and one line says what to do, as before. With a good Node already here, nothing is downloaded. What other installers print (herdr's, an app's) is folded into one line when they succeed and shown in full when they fail. At the end it prints a summary: which path it took, the board's address, and what to do next, said once. The board comes up at `http://127.0.0.1:4790`, or on the next free port when 4790 is taken. Over SSH, or with `OPEN_BROWSER=0`, no browser opens: open that address yourself.

Run from a terminal, the install asks only about what has more than one choice on this computer, for example where sessions open or which command a new session runs. Each question says in one line what it decides. Enter keeps the value marked `*` (the auto-detected one). A number sets your own. Once you have answered every question (Enter counts as an answer), the board does not ask them again. If the questions stop before that (no answer in time, Ctrl-C), the board asks once, the first time you open it (first-run setup).

### 2. What happens next depends on what you use

**You use herdr.** whosup becomes a herdr plugin.

- herdr is running: the board starts as soon as the install finishes, and your browser opens it.
- herdr is not running: the summary tells you what to type: `herdr`. The board starts with it. When the folder herdr is in is not on your PATH, the summary writes the command with its full path, so it runs as typed.
- You can also skip the one line and install the plugin yourself. It does the same thing:

  ```bash
  herdr plugin install fivetaku/whosup --yes
  ```

From then on the board starts whenever herdr starts. To start it by hand, run this in a terminal inside herdr (from a terminal outside herdr, add `--session <desk name>` right after `herdr`):

```bash
herdr plugin action invoke fivetaku.whosup.start
```

**You use only the Herdr desktop app or the Ovis desktop app (no herdr).** whosup is installed on its own; nothing else is installed.

- The board starts right away, your browser opens it, and it starts again every time you log in.
- The terminal app is not asked: there is no herdr desk whose terminal window could come forward.
- *Herdr app sessions open in* is asked only when the Herdr app's own core is here.
- The sessions of an app that runs its own core (such as the Ovis desktop app) show on the board too. The install says so in one line, for example `Sessions of <app> show on the board too.` While the app is running you can open new sessions, close them and start them again from the board; clicking a session shows it in the app window when the app knows the `ovis://` link (an Ovis version with that link, pending upstream), and otherwise opens it in a browser tab, because such an app cannot be told from outside which session to show. See [Apps that run their own core](#apps-that-run-their-own-core).
- The app does not have to be running. If it has run on this computer before, the installer still takes this path. Start the app and its sessions show on the board.
- From then on you use the `whosup` command: `whosup start`, `whosup stop`, `whosup update`, and more. See [Standalone install](#standalone-install-no-herdr).

**You have nothing yet.** The installer asks what you want to use (see the table above), installs it, then installs whosup.

- *Desktop app* (the Herdr app, or the Ovis app): whosup is installed on its own and the board starts. The app has to be opened once before its sessions show on the board: the installer opens it for you where it also opens the browser, and otherwise the summary tells you to open it. Go through the app's first screens, then open a new session from the board.
- *Terminal* (herdr): whosup becomes a herdr plugin. The summary tells you to start herdr; the board starts with it. If `~/.local/bin` is not on your PATH, the summary writes that command with its full path, so it runs as typed in this terminal, and prints the one line that adds the folder to your PATH for terminals you open from then on.
- whosup does not remove an app it installed for you. `whosup uninstall` says so in one line and where the app is.

**An agent installs it for you.** Ask your agent to run the same one line.

- With no terminal to ask in, nothing is asked. The board asks once, the first time you open it.
- On a computer with nothing to run sessions in, the default is installed without a question: the Herdr app (the Ovis app where the Herdr app cannot be installed, herdr where neither can). `WHOSUP_ENV` chooses another.
- The summary is in the command's output, so the agent can tell you the board's address and the next step.
- A script run from a terminal is still asked. Add `WHOSUP_NO_SETUP=1` to skip the questions: `curl -fsSL https://raw.githubusercontent.com/fivetaku/whosup/main/install.sh | WHOSUP_NO_SETUP=1 sh`

Running the one line again does not switch paths: a herdr plugin install is left as it is (the summary says how to update it), and a standalone install is updated in place.

On the way to your first session:

- **macOS permissions.** Normally no permission dialog appears. Only restoring a minimized window and split screen need the Accessibility and Automation permissions; after you turn one on, restart whosup. See *Jump* under [Features](#features).
- **macOS and your folders.** When you pick a folder inside Desktop, Documents or Downloads for a new session, macOS asks whether the app may access that folder. Allow it, or pick another folder.
- **Claude Code's "trust this folder?" prompt** starts with the cursor on "No, exit". Move down to "Yes, I trust this folder", then press Enter. That screen is Claude Code's; whosup cannot change it.
- **herdr and the Herdr app greet you in English** the first time they start. Those welcome screens are theirs; press Enter to continue.
- **Korean text with gaps between the letters** in some terminal apps (macOS's own Terminal, for one) comes from how the terminal draws the font. The text whosup prints has no extra spaces.

### 3. Open more desks whenever you like (herdr)

```bash
herdr --session work      # any name, any terminal
```

Every running desk shows up on the board by itself. No list to maintain.

### On Windows

The one-line installer and the standalone install do not run on Windows. Install the herdr plugin there:

```powershell
herdr plugin install fivetaku/whosup --yes
```

The install asks nothing on Windows (herdr runs the install step without a visible console), and first-run setup asks the first time you open the board. Actions carry a `win-` prefix (`win-start`, `win-doctor`, …). See [Windows](#windows).

---

## Why whosup?

- **You stop polling sessions.** The top band tells you how many sessions need input, failed, finished, or are running. The "next" line names the one to look at first and quotes the question it is asking.
- **One click, right session.** Click a session and herdr focuses it, in any tab of any desk. On macOS it can bring your terminal app forward too.
- **Restarts don't lose conversations.** After a reboot herdr restores the sessions but not the agents. Empty sessions get a **resume** button that finds the newest Claude Code conversation for that folder and runs `AGENT_CMD --resume <id>` in the session. Resume reads Claude Code's conversation history only; with any other agent the session starts a fresh conversation. An empty session with no conversation to continue shows **start agent** instead.
- **Colour means something.** Black and white everywhere, orange for the one thing to look at next, red for failures. Nothing blinks on a loop.
- **It tells you even when you look away.** The tab title shows how many sessions are waiting, e.g. `(3) whosup`, and the favicon lights its orange cell. A session that just raised its hand gets one short orange ring. The header's sort button switches between **by desk** and **neglected first**, which slides the longest-waiting sessions to the front of each desk. Turn on **alerts** in the header for a desktop notification; clicking it jumps to that session.
- **Nothing waiting gets lost.** A session that needs you stays on the board until you deal with it — past midnight, after a restart, through a herdr hiccup. **seen** only snoozes it for 30 minutes; if it still needs you, it comes back. Closed sessions stay in a **recently closed** row for 7 days and sessions you **stash** stay there until you restore them; from that row you can resume or restore them. A stashed session that starts working again comes back by itself. Pin the sessions you always watch to a row at the top.
- **It says when it doesn't know.** If whosup cannot reach herdr, the header shows *disconnected · last collect HH:MM*, the tab title turns into `(!) whosup`, and the favicon goes grey — instead of a calm board that is quietly out of date.
- **Light, dark, your language.** The header button cycles the mode (auto / light / dark); the EN / 한 buttons in first-run setup and in **settings** switch the language (English by default, 한국어). Palettes follow what real IDE themes use, with text contrast kept at WCAG AA.

---

## What you see

<p align="center">
  <img src="assets/board-light-en.png" alt="whosup board, light" width="900"><br>
  <img src="assets/board-dark-ko.png" alt="whosup board, dark, Korean" width="900">
</p>

| Area | Meaning |
|---|---|
| **State band** | Counts for needs input · failed · finished · running · idle · sessions, plus today's attention events and how many were handled within 3 minutes. Click a number to filter. |
| **Next line** | The single session to look at first and why: the pending question, the failure, or the finished answer. When no session has an agent running, it shows the next step instead: open a new session. |
| **Desks** | One row per desk, its sessions in herdr's pane order. Session header: label · git branch (the desk name when there is no branch) · state, with a number 1–9 on the first nine waiting sessions in the shared order (e.g. `needs input 3`; press 3 to jump there) · time waiting (for running and idle sessions, time since your last request) · tags for the failure kind (e.g. usage limit) and *unreachable*. Below it, one line of context. |
| **Session line** | The question the agent is asking (permission box, trust prompt, A-or-B), its last sentence, or your last request, whichever matters for that state. |
| **resume** | On empty sessions after a restart: continue the newest conversation for that folder. With no conversation to continue, the button reads **start agent** and starts a fresh one. |
| **+ new session** | Pick a desk and a folder (going into a folder in the list picks it); whosup opens a tab there, starts your agent, and focuses it. |

---

## How it works

```
desks (herdr sessions: main, side, …)
   └─ pane list + agent list, every 3 s  ──►  whosup collector  ──►  SQLite (node:sqlite)
                                                                       │
browser  ◄──  http://127.0.0.1:4790  ◄──  board server  ◄─────────────┘
   │
   └─ click  ──►  pane.focus over herdr's socket  ──►  the herdr pane
```

One Node process, no build step. herdr's startup hook is a one-shot command: when herdr starts, it launches whosup as a background server and returns. The server then keeps running on its own — herdr does not supervise or stop it — so use the `stop` action to shut it down. Session state comes from herdr's agent detection (working / blocked / done / idle); the question text is read from the session screen; the last request comes from Claude Code's conversation history (`~/.claude/projects`, or `CLAUDE_PROJECTS_DIR`). Sessions running other agents show no last request; the Resume row below says how they resume. The collector also listens to herdr's events, so a session that changes state is collected right away instead of waiting for the next 3 s pass, and open board tabs are updated at once. Without the event stream the 3 s pass still runs.

**Trust model.** By default, the server listens only on 127.0.0.1. The local board has no login. It rejects cross-site browser writes, but programs on this computer can use the local API, including changing `AGENT_CMD` and sending input to sessions. Keep this privileged listener private; do not expose it through a proxy or port forward. Direct Tailscale access runs over an authenticated network: Tailscale identity and access rules control who can connect, not whosup. Devices of the server node's own Tailscale account can operate the board; every other device that can reach it observes read-only. Read-only does not hide session paths, requests, questions, terminal screens, chat or settings (`GET /api/settings` includes `agent_cmd`).

With `WHOSUP_TAILSCALE=1` the server also listens on this device's Tailscale address: view-only, except for your own devices. See [Opening the board on your tailnet](#opening-the-board-on-your-tailnet).

---

## Features

| Feature | Description |
|---|---|
| Auto-discovery | Every running desk and session, no configuration |
| Attention states | needs input · failed · finished · running · idle · empty |
| Question extraction | Permission boxes, trust-folder prompts, and "A or B?" questions are shown verbatim |
| Jump | Click → `pane.focus`, and on macOS the terminal window showing that desk comes forward. The terminal app is found automatically; when no window shows the desk, a new one opens (Ghostty and Terminal). macOS permissions: while the app has a window on screen, a click asks for none and no system dialog appears. When the app has no window on screen (minimized or hidden), whosup first reopens the app, which needs no permission either and brings a minimized window back (without the permissions whosup cannot tell which window is minimized, so when another window of the same app is on screen, a minimized one stays where it is). Only when that brings no window back, and for split screen, does whosup use the Accessibility and Automation (System Events) permissions, and macOS may ask then. When one is missing or was denied, the board shows a notice (not the red *disconnected* mark): press it to see what does not work, where to turn it on (System Settings → Privacy & Security → Accessibility, or Automation → System Events, under the app that started whosup, named in the notice) and that whosup has to be restarted afterwards. If you have already given both permissions, nothing changes for you |
| First-run setup | First-run setup shows detected choices. Reopen it in Settings to review them. |
| Where a click goes | For herdr, choose Terminal or Web. Web needs a detected Ovis for the desk. Keep a terminal selected for fallback if Ovis goes away. These click targets are local only. Remote herdr cards open inside the board, not in a native window or an Ovis tab. |
| Herdr app sessions | For herdr-core, choose Terminal (`hc attach`) or App. Under App, select Herdr or Ovis. This choice does not move a session between cores. |
| Other apps' sessions | With Ovis selected for its own core, whosup uses the app link when available, otherwise the session URL opens in a browser tab. Ovis 0.5.4 on macOS had no `ovis://` handler. |
| Resume | Claude Code: the session's own conversation, else the newest one in its folder that is not live in another session → `AGENT_CMD --resume`. OMO, Codex, Grok and agy: only the conversation whosup recorded for that session, opened in that conversation's folder with the `resume_cmd:<agent>` command (defaults include `omo --session {id}` and `codex --no-daemon resume {id}`); no folder guessing. The board shows which one before you click. Other agents start fresh |
| New session | Desk + folder picker, runs your agent command The command field shows the saved command as a placeholder. Leave it empty to use that command, or type another for this `POST /api/new` only. The saved command does not change. |
| Desks (optional) | Declare desks and sessions per monitor in `desks.json`; the `desks-apply` action creates what is missing, idempotently |
| i18n | English by default, 한국어 on request (the EN / 한 buttons in first-run setup and in **settings**, or `?lang=ko`). The choice is kept per browser |
| Theme | auto / light / dark (header button, `?theme=`), researched IDE palettes |
| Read-only mode | `WHOSUP_READONLY=1` blocks clicks that open sessions in a native terminal, app or web terminal tab, as well as changes, settings writes and folder lists. With **Open in board** enabled, clicking a herdr or herdr-core session can still open the experimental session window to observe its screen, state, chat and commands. Live attach, file suggestions, input, uploads and voice are refused. Read-only does not hide content — see the trust model |
| Seen = snooze | **seen** on any waiting session hides it for 30 min; **unsee** brings it back now |
| Pin | Pinned sessions sit in a row above every desk, in both sort modes |
| Stash & recently closed | Stash an idle session; closed sessions stay under **recently closed** for 7 days, stashed sessions until you restore them; a stashed session that starts working again comes back by itself |
| Next session | Failed sessions come first, then those needing input, then finished sessions, oldest first within each group. Idle agents ready for another message come last, longest idle first. Being idle doesn't trigger an alert. |
| Keyboard | `n` (or `ㅜ` with a Korean layout) opens new session · Tab moves between sessions and Enter or Space opens the focused one · with no session focused, Enter jumps to the next session, or saves/opens in an open panel · 1–9 jump to the numbered session · Esc closes the panel. `n` and 1–9 are ignored while you type in a field |
| Re-alerts | A session left waiting is alerted again every 15 min, up to 4 times; alerts close when the session is handled |
| macOS alerts (optional) | The server can send macOS notifications even with the tab closed — off by default |
| Split screen (optional, macOS) | Clicking a session puts the board on the left part of the screen and the terminal on the rest (`split_pct`) — off by default, needs the Accessibility and Automation permissions (see *Jump*) |
| Honest state | Last collect time in the header; *disconnected* when collects stop; sessions in an unreachable desk are kept and marked |
| Settings | Connection: choose where each engine opens sessions. New session: set the agent command. Notifications: change alerts. Advanced: adjust timing, the Windows shell and browser-only preferences. |

### Plugin actions

| Action | What it does |
|---|---|
| `fivetaku.whosup.start` | Start the board (also runs at herdr startup and, when herdr is running, right after an install) |
| `fivetaku.whosup.stop` | Stop it |
| `fivetaku.whosup.status` | URL (port) and PID |
| `fivetaku.whosup.open` | Open the board in the browser |
| `fivetaku.whosup.desks-apply` | Create desks/sessions from `desks.json` |
| `fivetaku.whosup.desks-status` | Declared vs existing sessions |
| `fivetaku.whosup.autoconf` | Check this machine again, update the auto-detected values and print them (see [Where each value comes from](#where-each-value-comes-from)) |
| `fivetaku.whosup.win-*` | The same actions on Windows (`win-start`, `win-stop`, `win-status`, `win-open`, `win-desks-apply`, `win-desks-status`, `win-autoconf`), plus `win-doctor` |

---

## Experimental session window

**Three keys for a programmable keypad.** On a writable board (local, or the owner coming in over the tailnet), give the board or session window focus. These aren't global shortcuts. No particular keypad has been verified.

1. **Next:** Press `Option+]` on macOS or `Alt+]` elsewhere. After a successful send, press it again when you're ready to move on. If you haven't sent anything and the input is empty, moving on skips that session for 30 minutes unless its state changes or a new event arrives. Next won't discard a draft or interrupt dictation, text composition or a send.
2. **Mic:** With the session window focused, hold `Option+[` (or `Alt+[`) to speak. Release to send what you said. Without a keypad, hold `Space` in an empty input instead: listening starts at once and releasing sends (a press shorter than 0.4 s is ignored). To check the words first, tap the key (or click the mic) to keep recording and tap again to put them in the input. Dictation needs microphone access and either a configured local speech engine or browser speech recognition. Browsers open the microphone only on an HTTPS address or on localhost of the board computer: on a plain `http://` tailnet address, `Space` in an empty input is just a space, and `Option+[` or the mic button says voice needs HTTPS. With the owner's Tailscale Serve configured, it names the HTTPS address to open.
3. **Send:** Check the text, then press `Enter` in the input to send if the session accepts it. During recording, `Enter` stops and sends the transcript without a review step; `Esc` cancels recording instead.

Off by default. The **Open in board** button in the header (a window icon; it shows a terminal `>_` while off) turns it on for that browser only, and pressing it again turns it off. While it's on, a click on a session opens a window inside the board instead of jumping to the terminal. A remote board has no such button: a click there always opens the session window. This is experimental: it can change or go away, and it types into real terminals, so read the limits first.

With **Open in board** on, both terminal herdr desks and herdr-core sessions (Ovis and Herdr desktop apps) open inside the board. The window has a Chat tab and a Terminal tab; a session with no readable chat history opens on the Terminal tab. On app sessions the Chat input submits nonempty text together with Enter in one step (it never leaves text without Enter). That requires the raw agent state `idle`, `working` or `done`. For `idle` and `working` the core types only if the state is still the same; `done` has no such condition, but the core never types into a program that reports itself blocked. Agents that report their own state (such as OMO) don't need Claude's input screen; their blocked report is what stops input. Esc and Ctrl+C can be sent from any writable connection.

When the screen shows an ordinary Claude Code question, the window shows its options as buttons. That includes app (herdr-core) sessions and Claude Code's multi-question form (the tab row above the question). An option that opens a free-text field (Type something) isn't shown as a button. OMO's question prompt (Ask user) also gets buttons when it is a single question with a single choice; a button sends only the number key, because OMO submits on the number. OMO's multi-question and multi-select prompts and its free-text line (Type your own answer) get no buttons; answer them in the Terminal tab. Codex 0.172 has no question tool in its default mode, so Codex gets no answer buttons. Attachments (the + button, paste or drag-and-drop) also work for app sessions: there every file path, images included, is added to the end of the message and sent with Enter in one go, and the agent reads the file from that path. On herdr desks images are pasted separately.

While a session waits on a question or a confirmation, permission prompts included, **Answer in terminal** switches the window to the Terminal tab. That tab is the real terminal: keys you type there and keys from the key row go straight to the terminal, with no screen check. Answer while watching the screen.

Answer buttons and Chat input read the screen and then press the key, so the screen can still change in between. On app sessions the core may also hold a key for a moment while someone is typing in the app. The checks narrow this window but don't remove it. The model, effort, permission-mode and ultracode chips work on app sessions too, for Claude Code sessions: the command (`/model`, `/effort`) is pasted and submitted in one core request only while the screen is unchanged and the session is idle, and each key inside the picker is sent only while the screen is still the one it was chosen for. OMO and Codex sessions show the model and reasoning effort read from their conversation log as chips you can't click (Codex only when its conversation is confirmed); change them inside that agent, in the Terminal tab.

#### Terminal tab

- **A real terminal.** On a writable connection (local, and the remote owner) the Terminal tab attaches to the session's terminal with xterm.js, draws its bytes as they come and sends what you type as is. This works for herdr desks and app sessions. Attaching needs `python3` on the board computer and is refused on Windows. View-only and read-only connections, and a failed attach, show repeated screen reads instead.
- **Window size.** On attach the real terminal takes the window's rows and columns (as in Paseo and Ovis), so an app window showing the same session follows it. The font size is picked from the window width so that 80 columns fit, between 10 and 14 px. Closing the window or stopping the board (SIGTERM or SIGINT) puts back the size the window took.
- **Takeover.** A herdr desk terminal takes one screen at a time. When another screen (another device included) opens the Terminal tab of the same session, the screen attached before shows "Another screen took this terminal" and falls back to screen reads; **Take back** attaches it again. App (herdr-core) sessions accept several attached screens, so nothing is taken over there.
- **Key row.** Under the terminal there are always 13 keys, desktop included: Esc, Tab, Ctrl, ↑, Shift, keyboard, mic, Alt, Paste, ←, ↓, →, Enter. Ctrl, Alt and Shift latch: they stay on until the next key and then turn off. The keyboard key opens and closes the phone keyboard. **Paste** reads the clipboard and pastes it; where the clipboard can't be read (such as a plain `http://` tailnet address) it opens a box to paste text into, and Send pastes that text into the terminal.
- **Phone input line.** On phones (touch screens) a text line sits under the terminal, where the phone keyboard composes text (Korean, Japanese, Chinese and so on). Send (Enter) pastes the text into the terminal and presses Enter. With Ctrl, Alt or Shift latched, exactly one character is sent as a key chord (such as Ctrl+C) without Enter. A line sent before the terminal is attached stays in the input with a note.
- **Alongside other panels.** While the first-run guide is showing, no session window opens. While session windows are open, the guide doesn't appear; a note asks you to close them, and an automatic guide comes back the next time the board opens. At desktop widths the Settings and New session panels open in the board area beside open windows instead of covering them. Where a window covers the whole board (phones and similar), they open over it.

#### Input details

The Chat tab and stats chips work for Claude Code and OMO sessions (app sessions included). Codex sessions get them only when whosup confirms that pane's conversation: start codex with `--no-daemon` and install its SessionStart hook ([docs/codex-session-hook.md](docs/codex-session-hook.md)). Otherwise the Chat tab says why in one line (shared-daemon mode, no hook record, not confirmed yet, or no chat log) and the window shows the Terminal tab. Answer buttons work for Claude Code and OMO. The `/` list offers Claude Code's commands and skills, OMO's prompt templates (`/<name>`) and skills (`/skill:<name>`), and Codex's built-in commands (Codex 0.172 doesn't read `~/.codex/prompts`, and its skills are `$<name>` mentions, not `/` commands, so neither is listed). Chips that change model, effort, permission mode or ultracode are Claude Code-only. Other agents can use the Terminal tab, but their prompt/input compatibility has not been verified; use the Terminal tab or the native terminal when the popup refuses input.
- **What the Chat tab can send.** On a writable connection (local or remote owner), Chat text and ordinary keys require an idle, finished or working session with a recognized input screen. Esc and Ctrl+C bypass the prompt-state gate only after the pane is found; they are not exceptions to view-only or read-only restrictions. Keys typed in the Terminal tab skip this gate.
- **Trust, permission and plan prompts get no answer buttons.** At a trust-folder prompt, a permission box, a plan approval, or any selector whosup can't classify, the window shows no answer buttons and blocks text input. OMO's permission prompt (Permission required) and Codex's approval prompt (Would you like to run the following command?) are treated the same. Answer with **Answer in terminal**, or use **Open native terminal**, which only appears on a screen opened on the board computer.
- **Ordinary questions only, and only fresh ones.** Answer buttons appear for a plain "which one?" question read from the screen just now. Each button is tied to that exact question and screen. If either has changed when you click, nothing is sent: the window shows the new state and you choose again. An old click is never replayed. The same holds on app sessions and for OMO questions.
- **Not atomic.** herdr can't check a screen and type into it as one step. whosup reads the session again right before each keystroke from an answer button or the Chat input, but the terminal can still change in that gap, because the agent moved on or someone typed in the real terminal. The checks lower the chance of a key landing on the wrong prompt. They don't remove it. Don't treat the window as a security boundary, and use the terminal when a wrong key would be costly.

#### Delivery and privacy

- **Failed sends.** A refused or failed send leaves your draft in the box.
- **Delivery limits.** Identified popup actions reuse a pending result or a result completed within five minutes, scoped to the same target and database object in this server process. The window holds at most 1,024 requests per database; when full, new requests are refused. This is not durable exactly-once delivery: restart, database replacement or expiry ends the protection, and clients without request IDs have none. A lost response can still mean the input arrived. Check the native terminal before sending again; a deliberate new action gets a new ID.
- **What's recorded.** Accepted input attempts to add an `owner_input` event to this computer's whosup database: text is limited to its first 500 JavaScript string units; keys and controls store their names, and answers store a question identifier and choice or cancellation. Guard refusals record only the operation kind and reason; not every failed request creates an event. A storage failure does not undo input already sent. There is no automatic event expiry or event-history viewer in the board; `/api/events` sends change notifications, not these rows. Programs with access to your database can read them. Sent text can also appear in terminal screens or chat visible to read-only viewers, and the receiving agent may send it to its provider. Attachments are stored in a per-user temp folder; old dated folders are cleaned opportunistically on later uploads, not on a guaranteed seven-day timer. Typing in the Terminal tab records no content: each attached stream adds one `owner_input` event (kind `terminal`) with the number of bytes passed on.
- **Voice input (local, optional).** The server runs a local executable for transcription. An existing `WHOSUP_STT_BIN` path takes priority; otherwise it searches for `mlx_whisper`, then `whisper`. The override path is classified as MLX if its name contains `mlx`, otherwise as Whisper. `WHOSUP_STT_MODEL` overrides the default (`mlx-community/whisper-large-v3-turbo` for MLX, `turbo` for Whisper). Cleanup of the temporary recording directory is attempted after success or failure. If no engine is found, the UI can use `SpeechRecognition` or `webkitSpeechRecognition`; that browser service may process audio remotely. No STT engine or browser service was exercised for this documentation update, so no platform compatibility or offline-processing guarantee is implied. Remote view-only and read-only connections cannot use voice; the remote owner can, on an HTTPS address (Tailscale Serve). With MLX, a Python process that loads the model starts when recording starts, so the words come back as soon as you stop talking. It handles one recording and exits (or after 5 minutes unused). Each recording has one 90-second transcription limit: if that process dies without an answer, the executable transcribes within the time left; if the limit runs out, that recording fails.
- **Platforms.** Terminal-tab attach needs `python3`, and the code explicitly refuses it on Windows. STT discovery uses POSIX path conventions; Windows attachment and voice behavior have not been verified. Remote view-only and read-only connections use screen reads, never attach; the remote owner attaches like a local user.

Accepted delivery and saved audit history are separate outcomes. When accepted input returns `audit.ok=false`, the local window warns that delivery was accepted but its log could not be saved, even if the popup closes. It does not restore that input as an unsent draft. Rejections still show their refusal reason. The popup never retries automatically, and replay protection is not shared across server processes.

Ordinary-answer events also store the server's `confirmed` result, not a client claim: `true` means the server sent Enter after its fresh checks (for an OMO question, which submits on the number, that it sent the number after them); `false` means it dispatched the choice or cancellation without that Enter. Neither value proves the agent received or acted on the input. `source: 'owner'` classifies the local API action; it does not authenticate a person. Terminal delivery and event storage are not atomic, and a database failure can leave no audit row.

### Opening the board on your tailnet

`WHOSUP_TAILSCALE` is unset by default, and the board listens on 127.0.0.1 only. Set `WHOSUP_TAILSCALE=1` in `.env` and restart to also listen on this device's Tailscale IPv4 address, on the same port. It does not bind 0.0.0.0, LAN addresses or public addresses. The Host check accepts localhost names and addresses; with tailnet enabled, it also accepts this device's tailnet address or MagicDNS name from tailnet peers. A remote connection using a localhost Host gets no local write authority: that also depends on both socket endpoints and forwarding headers, not Host alone. If Tailscale isn't running, the board starts on 127.0.0.1 alone and logs the reason.

A direct tailnet connection from your own device works like the local board (see [what the owner can do](#owner-only-work-through-tailscale-serve-opt-in)). whosup asks the local Tailscale client (`tailscale whois`) who owns the connecting tailnet address and re-checks at most every 30 seconds per address: the device must be untagged and belong to the same login as this untagged server node. Any other connection is view-only, and so is `WHOSUP_READONLY=1` for everyone: another person's device, a tagged node, or any lookup error. View-only connections can read the board and, in a session window, the mirrored screen, the session state (model and effort included), the chat and the command list. For every agent the chat carries requests, answers and one-line tool-call summaries, never tool output or thinking; the command list carries names and descriptions: Claude Code commands and skills, OMO prompt and skill names (from the agent folder and the session folder's `.agents/skills`), and Codex built-in commands. Live view, file suggestions, text, keys, answers, uploads and voice requests are refused, and settings or anything else on the board can't be changed.

Before you turn it on:

- **There's no login.** Every device and user your tailnet's access rules let reach this machine can read the board, its settings, terminal screens and chat history. Only your own untagged devices get input rights, and that includes every untagged machine logged in with your account (servers, VMs); tag such machines or narrow your access rules if they should not operate the board.
- **Don't put a reverse proxy or tunnel in front of the 127.0.0.1 listener.** That listener is the privileged one: a request from this computer with a localhost `Host` and no forwarding headers counts as you sitting at it, with full input rights. A proxy that rewrites `Host` and drops those headers hands that to everyone who can reach the proxy.

### Owner-only work through Tailscale Serve (opt-in)

On the direct tailnet board your own devices already work as the owner. Tailscale Serve is an alternative route with the same owner rights, over HTTPS and without turning on the direct listener: configure a **separate loopback listener** for private Tailscale Serve. Never proxy the privileged local board, and never enable public Funnel for this service.

| Setting | Value |
|---|---|
| `WHOSUP_OWNER_SERVE_PORT` | An unused loopback backend port, different from the local board port. |
| `WHOSUP_OWNER_SERVE_ORIGIN` | The exact HTTPS origin on your tailnet (`https://<full-magicdns-name>:<serve-port>`), not the backend URL. |
| `WHOSUP_OWNER_SERVE_KEY` | A private upstream path capability. Generate at least 32 random bytes, encoded as hex; do not use a login name or password. |

Map the external **root** of that HTTPS origin to `http://127.0.0.1:${WHOSUP_OWNER_SERVE_PORT}/${WHOSUP_OWNER_SERVE_KEY}/` in Serve. These are placeholders, not a browser link. Open the external root on the phone; the browser never needs the key. Keep the expanded target out of access logs, shell traces, copied status output and screenshots. No whosup account or configured email is needed: the verified Serve identity must match the owner of the untagged server node. Keep tailnet access rules narrow: others who can reach the board may still see sensitive session content.

The owner works like someone at the computer: open sessions in the board window (herdr and herdr-core), start sessions in any folder under home on any desk, with the stored or a typed command, send any text including `/` commands and `!` lines, attach files and images, press terminal keys, change the model, effort, permission mode and ultracode chips, use voice input and the Terminal tab, use the **Next** button (Option/Alt+]), mark, pin, stash, close and resume sessions, start and stop desks and change settings. Only actions that work on the server computer's own screen stay off: no remote action raises or brings forward a window there, and the Ovis app cannot be launched remotely. When the Terminal tab attaches, the real terminal takes that window's size (the phone's, on a phone) and gets its size back when the window closes. A herdr desk takes one screen at a time, so opening the same session's Terminal tab on another device takes it over from the screen before. With `WHOSUP_READONLY=1` the owner cannot type or pick folders either. To turn the feature off, remove the Serve mapping and the three settings and restart whosup.

Browsers allow the microphone and the clipboard only on HTTPS or on this computer's own `127.0.0.1`. On the plain `http://` tailnet address voice input does not work, and the board shows the Serve HTTPS origin to open instead; the **Paste** key opens a small box to paste text into and sends it to the terminal. Browser alerts likewise need HTTPS or localhost on the board computer: on an `http://` address the bell button and Settings say why they are off. macOS alerts appear on the board computer whether or not the board tab is open. On phones the Terminal tab adds a text line under the terminal: the phone keyboard composes the text there (Korean, Japanese, Chinese and so on), and **Enter** sends it to the terminal. With Ctrl, Alt or Shift latched, a single character goes as a key chord without Enter.

---

## Settings

Put `KEY=value` lines in `.env` inside the plugin config dir (`herdr plugin config-dir fivetaku.whosup`; `~/.config/whosup` when run outside herdr). The file is read only when `start` launches the server, so after a change run the `stop` action and then `start`. A value set here wins over auto-detection; a value set in settings wins over both (see [Where each value comes from](#where-each-value-comes-from)). The `desks-apply` action does not read `.env`; it takes the agent command from `agent_cmd` in `desks.json`.

| Key | Default | Meaning |
|---|---|---|
| `PORT` | 4790 | next free port is used if taken |
| `OPEN_BROWSER` | 1 | open the tab once when the board starts (at herdr startup, or right after an install) |
| `AGENT_CMD` | claude | command used by resume and new session — put your wrapper here; **settings** can override it |
| `FRONT_APP` | automatic | Terminal window host (macOS / Windows). |
| `STALE_DAYS` (or `WHOSUP_STALE_DAYS`) | 3 | quiet days before a session is an archive candidate |
| `WHOSUP_READONLY` | 0 | 1 = read-only view: no changes, no folder list |
| `WHOSUP_TAILSCALE` | off | `1` (or `on`, `true`, `yes`) also opens the board on this device's Tailscale address: your own devices work as the owner, others view only. See [Opening the board on your tailnet](#opening-the-board-on-your-tailnet) |
| `WHOSUP_STT_BIN` · `WHOSUP_STT_MODEL` | auto · per engine | voice input in the [experimental session window](#experimental-session-window): the path to `mlx_whisper` or `whisper`, and the model it uses |
| `WHOSUP_SEEN_SNOOZE_MIN` · `WHOSUP_RENOTIFY_MIN` · `WHOSUP_RENOTIFY_MAX` · `WHOSUP_GONE_MISSES` · `WHOSUP_STALE_COLLECT_SEC` · `WHOSUP_CLOSED_KEEP_DAYS` · `WHOSUP_OS_NOTIFY` · `WHOSUP_UNREACHABLE_TTL_H` · `WHOSUP_SPLIT_PCT`  |  30 · 15 · 4 · 3 · 30 · 7 · 0 · 24 · 0 | Environment only: `WHOSUP_GONE_MISSES`, `WHOSUP_STALE_COLLECT_SEC`, `WHOSUP_UNREACHABLE_TTL_H`. |
| `WHOSUP_INTERVAL` | 3 | seconds between collects |
| `CLAUDE_PROJECTS_DIR` | `~/.claude/projects` | where resume and the last request look for Claude Code conversations |
| `HERDR_BIN_PATH` (or `HERDR_BIN`) | auto | path to the herdr binary; otherwise whosup tries `/opt/homebrew/bin`, `/usr/local/bin`, `~/.local/bin`, then `PATH` |
| `WHOSUP_RUNTIMES` | auto | what to read: `auto` (herdr desks and herdr-core terminals, whichever is there), `herdr`, or `herdr-core` |
| `HC_SOCKET` · `HC_SESSION` | auto · `default` | read this one herdr-core core only: its socket, or its name (the socket is then taken from that core's `core.lock` only, which follows `XDG_STATE_HOME`). With either set, `WHOSUP_CORES` and auto-detect add no other core. An `HC_SESSION` that does not fit the core-name rule (see `WHOSUP_CORES`) is ignored, as if it were not set |
| `WHOSUP_CORES` | auto | which other herdr-core cores to read, besides the Herdr app's core (`default`): core names separated by commas, `all` (every core that left a `core.lock` and has its socket), or `none` (the Herdr app's core only). When unset, auto-detect adds the cores of [apps that run their own core](#apps-that-run-their-own-core). A core name is letters, digits, `.`, `_` and `-`, up to 80 characters; `.` and `..` are refused. When two names point at the same socket, that core is read once, under the first name |
| `WHOSUP_CLICK_TARGET` | terminal | `terminal` / `web` (herdr only). An existing `both` is read as `terminal`. |
| `WHOSUP_CORE_TARGET` | app | `terminal` / `app`. For herdr-core, choose Terminal (`hc attach`) or App. Under App, select Herdr or Ovis. This choice does not move a session between cores. |
| `WHOSUP_CORE_APP` | automatic | `herdr` / `ovis`. Preferred app for App routing; unset follows the session’s core. If the selected app does not own the session’s core, whosup opens a terminal attached to that core instead. |
| `WHOSUP_WIN_SHELL` | `auto` | Shell for Windows terminal windows: `auto` / `powershell` / `pwsh`. |
| `WHOSUP_DESK_RESUME` | on | whether starting a desk resumes the conversations that were running before it stopped: `on` (always), `ask` (the board asks each time you start one), `off` (never); *Resume conversations when a desk starts* in **settings** overrides it |
| `HERDR_APP_BIN` · `HERDR_APP_NAME` · `HC_BIN` | `herdr-app` · `Herdr` · `hc` | the Herdr app command (jump, new tab, close a space), the app to bring forward on macOS, and the command used to open a herdr-core terminal in a terminal window. The app name is taken in this order: `HERDR_APP_NAME` > the name auto-detect found > `Herdr`. `HERDR_APP_NAME` is used for the Herdr app only, never for [another app's core](#apps-that-run-their-own-core) |

For isolated QA, a separate port is not enough. Use a disposable home, fresh `WHOSUP_STATE_DIR`, `HERDR_PLUGIN_STATE_DIR` and `HERDR_PLUGIN_CONFIG_DIR`, a separate port and browser profile, and test-only desks/sockets. Disable tailnet and browser auto-open. Never point QA at a live database or engine. Point `WHOSUP_DB` inside the temporary state directory if set. Use `WHOSUP_TAILSCALE=0` and `OPEN_BROWSER=0`.

### Desks (optional)

If you like a fixed layout — say one desk per monitor — describe it once and let whosup create it:

```json
{ "agent_cmd": "claude",
  "desks": [
    { "session": "main", "note": "left monitor", "agent": true,
      "panes": [ { "label": "api", "cwd": "~/src/api" }, { "label": "web", "cwd": "~/src/web" } ] },
    { "session": "side", "panes": [ { "label": "notes", "cwd": "~/notes" } ] }
  ] }
```

Save it as `desks.json` in the plugin config dir (`herdr plugin config-dir fivetaku.whosup`; `~/.config/whosup` when run outside herdr) and run `herdr plugin action invoke fivetaku.whosup.desks-apply`. It only adds what is missing. Open a terminal per desk wherever you like (`herdr --session main`).

### Agent restore

herdr can restart agents itself after a reboot (`[session] resume_agents_on_restore`, on by default in herdr). If you launch agents through a wrapper, set that to `false` and use whosup's **resume** instead, so the wrapper is used. With it set to `false`, starting a stopped desk from the board (**start**) makes whosup resume the conversations that were running in its sessions when it stopped; sessions where herdr already restarted an agent are left alone. With it on (also when config.toml does not set it), herdr brings the conversations back and whosup adds nothing. *Resume conversations when a desk starts* in **settings** (`WHOSUP_DESK_RESUME`) only decides what whosup resumes. A conversation not resumed at start stays in its place as an empty session, and you can still **resume** it one by one. Herdr app desks are resumed by whosup whatever this herdr setting says, and their conversations not resumed stay under closed sessions.

---

## Setup

### Standalone install (no herdr)

When this computer has no herdr but has herdr-core (the Herdr desktop app, or another app that runs its own core), the [one-line installer](#quick-start) installs whosup on its own. To take this path whatever is on the computer, run `curl -fsSL https://raw.githubusercontent.com/fivetaku/whosup/main/install.sh | WHOSUP_INSTALL_MODE=standalone sh`. It is refused when whosup is already a herdr plugin here, so one computer does not run two boards.

Where things go:

| What | Where |
|---|---|
| The program | `~/.local/share/whosup/app` (`$XDG_DATA_HOME/whosup/app` when `XDG_DATA_HOME` is set) |
| The install record (`install.json`) | Next to the program: `~/.local/share/whosup/install.json`. It holds the folders and the Node this install uses, so the `whosup` command and start at login keep using the same ones. If that Node is gone, or is no longer 22.13 or newer, another one is looked for |
| The `whosup` command | `~/.local/bin/whosup` |
| Settings (`.env`, `setup.json`) | `~/.config/whosup` |
| State (database, `auto.json`, logs) | `~/.local/state/whosup` (`$XDG_STATE_HOME/whosup`). If you already ran whosup by hand from a folder, `~/.config/whosup` keeps being used, so your history stays |

An `XDG_DATA_HOME` or `XDG_STATE_HOME` that is not an absolute path is ignored.

If `~/.local/bin` is not on your PATH, the summary spells the command with its full path and says so. If another program named `whosup` is already in `~/.local/bin`, it is left alone and the summary gives the longer command to use instead.

The installer is careful with what is already there:

- **Another folder in the program's place.** If a folder that whosup's installer did not put there is already at the program's place, nothing in it is run or changed. The installer says so and ends. Move the folder away and run the installer again.
- **Two installs at once.** If another whosup install is still running, the second one says so and ends without changing anything, however long the first one takes (it may be waiting at a question). `whosup uninstall` and `whosup autostart on` or `off` do the same while an install or update is running.
- **An install you stop part-way** (Ctrl-C, also at a first-run setup question, or a closed terminal) is undone. A new install removes what it had put in place. An update puts the version that was here before back, and starts the board again if it was running; if that board could not be started again, the installer says so, and you start it with `whosup start`. Settings and history are kept either way.
- **What an unfinished install left behind** is removed only after the board started from it is stopped and start at login is turned off. If that cannot be done, the folder is left as it is, and the installer says what to do and ends with an error.

The `whosup` command:

| Command | What it does |
|---|---|
| `whosup start` | Start the board |
| `whosup stop` | Stop the board. On Linux this stops the `whosup.service` user service too; if that service does not stop, it prints the command to type and ends with an error |
| `whosup status` | Whether the board is running, its address, and whether it starts at login |
| `whosup open` | Open the board in your browser |
| `whosup setup` | Go through first-run setup again, in the terminal |
| `whosup update` | Replace it with the newest version. Settings and history are kept, and a board that was running is started again |
| `whosup uninstall` | Stop the board, turn off start at login, and remove the program and the `whosup` command. whosup's own Node (`~/.local/share/whosup/node`), if the installer downloaded one, is part of the program and goes too. Settings and history are kept. An app the installer put in for you (the Herdr app, the Ovis app) is not removed: one line says so and where it is |
| `whosup uninstall --purge` | The same, and remove settings and history too: the settings and state folders written in the install record, no other folder. They are removed only when the program itself was fully removed |
| `whosup autostart on` · `off` · `status` | Turn start at login on or off, or show it |
| `whosup help` | Show this list |

**Start at login.** A new standalone install sets the board to start every time you log in: a LaunchAgent (`~/Library/LaunchAgents/dev.whosup.board.plist`) on macOS, a `systemd --user` service (`~/.config/systemd/user/whosup.service`) on Linux. Starting at login does not open a browser tab. To turn it off:

```bash
whosup autostart off
```

`whosup autostart on` turns it back on. An update keeps your choice. On Linux without `systemd --user`, the board does not start by itself at login; the summary says so, and you start it with `whosup start`.

On macOS, when start at login is set but could not be loaded right now, it begins at your next login. The install summary, `whosup autostart on` and `whosup status` say so. If `whosup autostart off` cannot remove the login item's file, it names the file that is left and ends with an error. If the service manager (launchd on macOS, systemd on Linux) still has the login item, it does not say that start at login is off: it prints the command to type and ends with an error.

**Update and remove.** `whosup update` downloads the installer again and runs it on the standalone path. Running the one-line installer again does the same. If the new version fails to install, a board that was running does not start in the new version, or you stop the update part-way, the old one is put back. An install that uses whosup's own Node gets the installer's fixed version when its Node is older, without asking (not with `WHOSUP_INSTALL_NODE=0`). An install or update that does not finish (it fails, or Ctrl-C) removes the Node it downloaded and puts the one before it back. The herdr plugin never downloads a Node, but uses whosup's own Node as its last choice when one is there. `whosup uninstall` keeps `~/.config/whosup` and the state folder unless you add `--purge`, and it prints what it removed and what it kept. If something could not be removed, it lists that too and ends with an error (exit code 1), so you can remove it yourself. If start at login could not be turned off, or the user service on Linux could not be stopped, it stops there and leaves the program in place. A folder in the program's place that the installer did not put there is left as it is.

### Installer options

Put these in front of `sh` in the one line, for example `curl -fsSL https://raw.githubusercontent.com/fivetaku/whosup/main/install.sh | WHOSUP_NO_LOGIN_START=1 sh`. They are read from the environment of the install command, not from `.env`.

| Variable | What it does |
|---|---|
| `WHOSUP_INSTALL_MODE=plugin` or `standalone` | Take that path whatever is on this computer |
| `WHOSUP_ENV=herdr-app`, `ovis-app` or `herdr` | On a computer with nothing to run sessions in: install that one without asking. If this computer cannot install it, the reason is printed and nothing is installed. Not used when something is already here or `WHOSUP_INSTALL_MODE` is given; one line says so |
| `WHOSUP_ENV_TIMEOUT=<seconds>` | How long herdr's installer, or an app's installer and each of its downloads, may take before it is stopped (900 by default) |
| `WHOSUP_REF=<branch, tag or commit>` | Install that version instead of the default branch |
| `WHOSUP_NO_SETUP=1` | Ask nothing, the choice of what to install included (the default is installed); the board asks on first open |
| `WHOSUP_NO_AUTOSTART=1` | Do not start the board right after the install |
| `WHOSUP_NO_LOGIN_START=1` | Standalone install: do not set the board to start at login |
| `CI` | None of the three above: nothing is asked, started or set to start at login |
| `WHOSUP_LANG=ko` or `en` | Language of what the installer prints and asks (otherwise Korean for a Korean locale, English for any other) |

The switches are off when empty, `0`, `false`, `no` or `off`, and on with any other value.

### Apps that run their own core

Some desktop apps run their own herdr-core, separate from the Herdr app's. The Ovis desktop app is one. whosup finds such an app by itself (auto-detect, lane L7) and shows its sessions on the board, in a desk of their own. Nothing to configure.

- **New session, close and resume work from the board while the app is running.** whosup asks the app's own local server on `127.0.0.1` to do it; it reads and uses no token. A new session opens as a tab in the desk you pick, or as a new desk in that app, and whosup types your agent command into it. Turning the desk off and on is not available for these sessions.
- With Ovis selected for its own core, whosup uses the app link when available, otherwise the session URL opens in a browser tab. Ovis 0.5.4 on macOS had no `ovis://` handler.
- whosup never starts a closed app to show a session.
- **A server that asks for a token or a login** is not operated from the board, and whosup does not go around it: its sessions can only be seen and jumped to.
- **A core that is no longer read:** if you chose the cores yourself (`WHOSUP_CORES`, `HC_SOCKET` or `HC_SESSION`), that choice comes first: a core left out of it is not read even while its sessions are open, and those sessions soon move to **recently closed**. A click on one before that opens nothing, and the board says the core cannot be checked right now.

How it is found: whosup asks ovis servers on `127.0.0.1` only, on ports 7317–7330 and on the ports listed in the bridge registry (`~/.config/ovis/bridges`, and its old name `~/.config/herdr-web-ui/bridges`). From the registry it uses only each entry's port and process id. The token is not taken out, kept or written anywhere. An entry is used only when its process is still running and, on macOS and Linux, is the one listening on that port (when that cannot be checked, the entry is used as before). A server counts only when it answers as ovis and says it shows herdr-core; the core name is the one that server reports. An ovis server that shows a herdr desk instead is used as that desk's web terminal, as before.

While the board runs, it looks at the registry again every 10 seconds and detects again when an app's server appears there, goes away or changes its port. The server of an app that has just started may not name its core yet; the board then asks again every 5 seconds, for up to about a minute.

Known limits:

- While the board runs, only the registry is watched. If an app you started after the board does not show up after a minute or so (its server is not in the registry, for example), press **re-detect** in **settings**.
- The core of an ovis server protected by a token is not read automatically. Its port is listed as "check". You can name the core in `WHOSUP_CORES`.
- The app's name is found on macOS only.
- In the rare setup where `herdr-app` handles more than one core, a click does not jump to the session inside the app, because `herdr-app` cannot tell which core a session belongs to. The session opens in a terminal window attached to its own core (`hc attach`) instead.

### Herdr desktop app

whosup reads the sessions of the Herdr desktop app through herdr-core, the app's core. There is nothing to configure when these are in place:

- **herdr-core is running on this computer.** The core writes its socket path to `<state>/herdr-core/<session>/core.lock` (`<state>` is `XDG_STATE_HOME`, else `~/.local/state`, plus `%LOCALAPPDATA%` on Windows; `<session>` is `HC_SESSION`, else `default`); `HC_SOCKET` overrides that. The socket in `core.lock` comes first; a socket auto-detect saw earlier is used only when `core.lock` or its socket is missing, and never for a core you named with `HC_SESSION`. The core counts as running while its socket exists. whosup never starts a core.
- **`herdr-app` is on `PATH`** (or set `HERDR_APP_BIN`): jump, new tab and closing a space go through it. Without it the sessions are still read.
- **`hc` is on `PATH`** (or set `HC_BIN`): it opens a session in a terminal window when the app has no window open, or always when *Herdr app sessions open in* is set to terminal window.

Auto-detection (lane L6) checks the socket and `herdr-app` at every start; first-run setup at install checks them too, to decide what to ask. `node scripts/doctor.mjs` reports this core (`default`, or `HC_SESSION`) as running only by its own socket; [another app's core](#apps-that-run-their-own-core) does not count. A click on a Herdr app session shows it in the app and brings the app (`HERDR_APP_NAME`, default `Herdr`) forward; with no app window open, `hc attach <terminal>` opens in a terminal window. With *Herdr app sessions open in* set to terminal window (`WHOSUP_CORE_TARGET=terminal`), it always opens with `hc attach` in a terminal window, even when the app is open.

If its sessions do not show up:

- `WHOSUP_RUNTIMES` must be `auto` (the default) or include `herdr-core`; `herdr` alone leaves the app out.
- `HC_SOCKET`, `HC_SESSION` and `XDG_STATE_HOME`, if you set them for whosup, must point at the same core the app uses.
- `node scripts/doctor.mjs` prints the core line (its socket, or *not running*), the state folders it looked in, and whether `herdr-app` was found; the `autoconf` action prints lane L6 with its reason (see [Where each value comes from](#where-each-value-comes-from)).
- On Windows it is not checked yet whether herdr-core listens on a named pipe.

### Ovis for herdr desks

[ovis](https://github.com/devswha/ovis) is a web client for herdr (chat, live terminal, phone app). whosup only finds a running ovis and fills in its address; it never starts or stops it.

On macOS, the Ovis 0.5.4 server installer from ovis.sh also enabled `tailscale serve`, forwarding tailnet HTTPS port 443 to `127.0.0.1:7317`. Check `tailscale serve status` after using that installer. This was not the whosup installer and does not grant write access to the board.

```bash
herdr plugin install devswha/ovis --yes          # from ovis's INSTALL.md
herdr plugin action invoke devswha.ovis.start
```

- As a herdr plugin, ovis starts with herdr on `http://127.0.0.1:7317` and follows the socket of the herdr session (the desk) that started it.
- One ovis server shows one desk. For another desk, run another ovis server on its own port with `PORT` and `HERDR_SOCKET=~/.config/herdr/sessions/<name>/herdr.sock` set (see Configuration in ovis's INSTALL.md). whosup looks at ports 7317–7330, and at the ports in ovis's bridge registry (see [Apps that run their own core](#apps-that-run-their-own-core)).
- At every start whosup checks those ports (lane L7); first-run setup at install checks them too, to decide what to ask. A port counts as ovis only when `GET /api/health?scope=bridge` answers with ovis's own fields. The desk comes from `HERDR_SOCKET` (or `HERDR_SESSION`) of the process listening on that port, read with `ps` on macOS and `/proc` on Linux. For each desk herdr lists, the address `http://127.0.0.1:<port>/?pane={pane}` is filled in. When whosup knows the server's `HERDR_SOCKET` and herdr lists a desk of the same name on another socket (the same name in another herdr), nothing is filled in and the port is listed as "check".
- On Windows, a detected Ovis port does not tell whosup which desk it serves. In **Settings > Connection**, find the signed Ovis candidate eligible for Web and select the running herdr desk you know it serves. Associate at most one candidate per desk. If the socket does not match, two servers claim the same desk, or you cannot confirm the match, leave it unassigned. Do not guess or enter a URL to bypass the check.
- For herdr, choose Terminal or Web. Web needs a detected Ovis for the desk. Keep a terminal selected for fallback if Ovis goes away. These click targets are local only. Remote herdr cards open inside the board, not in a native window or an Ovis tab.

The filled address is `127.0.0.1`, so it opens on the computer running ovis. Opening a web terminal from the board requires a writable local connection. For board access from another device, use the optional tailnet listener described above (read-only except for your own devices); do not forward the privileged local board port. On a phone, ovis's own app and relay provide separate access to ovis (see ovis's README). Observing a herdr or herdr-core session in the experimental window is still allowed in read-only mode.

### Windows

whosup runs on Windows too (Node and PowerShell, no `sh`), as a herdr plugin only: the one-line installer and the standalone install (`whosup` command, start at login) are macOS and Linux only. The plugin has Windows-only entries that herdr runs with `node`, so install and start the same way; the actions carry a `win-` prefix:

```powershell
herdr plugin install fivetaku/whosup --yes
herdr plugin action invoke fivetaku.whosup.win-start
herdr plugin action invoke fivetaku.whosup.win-doctor    # read-only check of this machine
herdr plugin action invoke fivetaku.whosup.win-autoconf  # what auto-detection found
```

To run it by hand instead (from the whosup folder, in your **desktop session** — not over SSH, where windows stay invisible):

```powershell
node scripts\doctor.mjs                 # what whosup can see: Node, herdr, pipes, PowerShell, Windows Terminal, desktop session
node scripts\launch.mjs start           # same as the start action (status · stop · open too)
# or in the foreground; settings go in as PowerShell variables (VAR=value is sh syntax and does not work here):
$env:FRONT_APP='Windows Terminal'; node bin\whosup.mjs
```

- Auto-detection runs before every start. At install (`launch.mjs install`) only Node is checked: nothing is detected, asked or written; `launch.mjs preflight` runs detection by hand. With `wt.exe` on `PATH`, Auto uses Windows Terminal; otherwise Windows opens the window in its default terminal.
- Started over SSH, or in Windows session 0 (a service; checked by `SESSIONNAME`, then the process session number — a logon task on the desktop has no `SESSIONNAME` but still counts as desktop), whosup counts as remote: it opens no browser and raises no windows (*Terminal app* = off), because nothing would show on the desktop. Start it from the desktop session to get windows.
- On macOS and Windows, Off leaves the window alone. On Windows choose the window host (Windows Terminal or the system default) separately from the shell. Auto prefers PowerShell 7 (`pwsh`) when installed, otherwise Windows PowerShell.
- `node bin\whosup.mjs` does not read `.env`; `launch.mjs` and the plugin actions do (plain `KEY=value` lines, nothing is executed).
- Needs Node 22.13+ for Windows from [nodejs.org](https://nodejs.org) (or nvm-windows, Volta, fnm) on `PATH`, and herdr on `PATH` (or `HERDR_BIN_PATH`).
- Not checked on a Windows machine yet: whether the Herdr desktop app (herdr-core) listens on a named pipe there, and whether herdr keeps whosup running after its startup hook returns. `win-doctor` shows both. Also not checked there: whether the board comes up by itself right after an install; if it does not, run the `win-start` action. At install on Windows nothing is asked: herdr runs the install step without a visible console (read from herdr's source, not checked on a machine). ovis ports are found on Windows, but not the desk each one shows, so they are listed as "check".

### Where each value comes from

Every setting takes the first value it finds in this order: **settings > environment variable (`.env` included) > auto-detected > built-in default.** A value you set in settings or the environment is never changed by auto-detection, and auto-detection never writes `.env` or settings values.

- **Settings**: saved in whosup's database on this computer and used right away. Clearing a field falls back to the next layer. **start with these** in first-run setup saves only the rows you picked yourself as values you set, so auto-detection does not change them afterwards; a row you left alone is not saved and keeps following auto-detection, and an item already set in settings or the environment stays as it is unless you touch it. A number you type in first-run setup at install is saved the same way (see below).
- **Environment / `.env`**: `KEY=value` lines in `.env` in the plugin config dir (`herdr plugin config-dir fivetaku.whosup`; `~/.config/whosup` outside herdr). Read only when `start` launches the server, so after an edit run `stop`, then `start`.
- **Auto-detected**: checked again before every start and written to `auto.json` in the state folder (herdr's plugin state dir; `~/.config/whosup` outside herdr). Nothing is written at install: detection there only decides what first-run setup asks. The server reads the file when it starts if it was just written there (same platform, under 2 minutes old); otherwise, as when you run `bin/whosup.mjs` directly, it detects again and rewrites the file, and a failed check leaves no auto values. **re-detect** in **settings** checks again without a restart (`POST /api/autoconf/refresh`); values you set do not change. Until first-run setup is confirmed, the board also detects again at most once every 5 seconds, so a web terminal started after whosup still shows up as a choice.

**First-run setup at install.** Installing from a terminal asks first-run setup's questions right there, on a first install only: an update or reinstall asks nothing and leaves a running board alone (a board that is not running is started when herdr is running; when herdr is not running, the install says to type `herdr`). Enter leaves an item auto-detected; a number is written to `setup.json` in the plugin config dir, and the board server reads that file (when it starts and while it runs) and saves the number as a value you set. Once at least one number was chosen, or every question was answered (Enter only included: then `setup.json` holds just a mark that first-run setup is done, with no value fixed, so those items keep following auto-detect), the board does not show first-run setup by itself. A question left for 120 seconds keeps the auto-detected value, and so does every question after it. If no number was chosen and not every question was answered (nothing to ask, no terminal, no input at all, or the time ran out), nothing is saved and the board shows first-run setup once on first open, with what it detects then (a web terminal that started later is among the choices). Ctrl-C at a question cancels the install itself: the same signal ends `herdr plugin install`, so nothing is installed and nothing is saved, numbers already typed included, and nothing more is printed (if the install command survives the signal, only the questions are skipped: a first install then asks on first open, and an install that asks again leaves your settings as they are). Nothing is asked when the install runs in the background of the terminal (`… &`) or on Windows, where herdr runs the install step without a visible console. To be asked again, update or reinstall with `WHOSUP_SETUP=1`, or run `node scripts/setup.mjs` from the whosup folder (Ctrl-C there just stops it, with nothing saved). `WHOSUP_SETUP=1` does not work on Windows, where the install asks nothing: there, run `node scripts\setup.mjs` by hand, or use **open first-run setup again** in **settings**. Asked again, Enter leaves an item as it is set now (a value you set earlier stays). While a board is running, numbers chosen with `node scripts/setup.mjs` reach it without a restart; numbers chosen during an update or reinstall take effect when the board restarts, because the running board may be the old version. `WHOSUP_NO_SETUP=1` skips the questions and `WHOSUP_NO_AUTOSTART=1` skips starting the board after the install; with `CI` set, neither happens. These switches are off when empty, `0`, `false`, `no` or `off`, and on with any other value. `WHOSUP_SETUP_TIMEOUT_S` changes the 120 seconds, and `WHOSUP_LANG=ko|en` sets the language of the questions (otherwise Korean for a Korean locale, English for any other). These are read from the environment of the install command, not from `.env`.

To see what was detected, run the `autoconf` action (`win-autoconf` on Windows) or `node scripts/autoconf.mjs` from the whosup folder (`--json` for JSON). It prints every lane with its value and reason, and marks values where an environment variable wins. A running board answers `GET /api/autoconf`, and `GET /api/settings` gives the origin of each setting in `origins`. In `auto.json`, `summary.options` lists the detected choices: `{ terminal_apps: [{ name, showing, opens_new }], agents: [] }`. `summary.cores` lists the cores of [apps that run their own core](#apps-that-run-their-own-core) that are read: `[{ name, app, web }]`. `summary.herdr_core` is `{ running, view_only }` for the Herdr app's core. The top-level `cores` holds what the board uses for each of those cores: `{ name, app?, url?, focus }`. `focus: false` means the app cannot be told from outside which session to show in its window: with a `url` (the app's local server answers this computer without a login), new session, close and resume go through that server, and without one the app is taken as closed and only close works, as described there; `focus: true`, or no `focus` on the Herdr app's core, means everything works as for the Herdr app.

| Lane | What is checked | What it sets | Where you change it |
|---|---|---|---|
| L1 | Operating system | Reported: herdr runs the `sh` entries on macOS and Linux and the `node` entries on Windows; OS alerts are not offered on Windows | — |
| L2 | Node 22.13+ with `node:sqlite` | Install stops with a message when Node is older | Upgrade Node |
| L3 | Desktop session: SSH (`SSH_CONNECTION`, `SSH_TTY`), Windows session 0 (no `SESSIONNAME` and session number 0), Linux without `DISPLAY`/`WAYLAND_DISPLAY` | Remote: the browser is not opened (`OPEN_BROWSER` 0); window raising is off too (macOS and Windows, `FRONT_APP` value `off`) | `OPEN_BROWSER`, `FRONT_APP`, *Terminal app* |
| L4 | Terminal app. macOS: the app showing herdr now, else the terminal the command was typed in (`TERM_PROGRAM`, or `TERM`), else an installed Ghostty, iTerm, WezTerm or kitty. Windows: `wt.exe` on `PATH`. Linux: not checked | macOS: raise the app showing the desk or open a window in the detected app, falling back to Terminal. Windows: use Windows Terminal if found, otherwise the system default terminal | *Terminal app* (lists the detected apps), `FRONT_APP` |
| L5 | herdr: binary, version, running desks | Reported; herdr desks are read when herdr is found | `HERDR_BIN_PATH`, `WHOSUP_RUNTIMES` |
| L6 | Herdr desktop app: herdr-core socket (the `default` core, or `HC_SESSION`), `herdr-app` command | Reported; its sessions are read while the core runs | `WHOSUP_RUNTIMES`, `HC_SOCKET`, `HERDR_APP_*`; where they open: *Herdr app sessions open in*, `WHOSUP_CORE_TARGET` |
| L7 | ovis on 127.0.0.1:7317–7330 and on the ports in ovis's bridge registry; for each server, the desk or the herdr-core core it shows | A web terminal address per desk; the click stays on the terminal window. Cores of [apps that run their own core](#apps-that-run-their-own-core) are read too | First-run setup, *Sessions open in* and the per-desk addresses; `WHOSUP_CORES` |
| L8 | `claude`, else `codex` on `PATH`; the Claude Code conversation folder | The agent command for resume and new session; whether resume can find conversations | Agent command in **settings**, `AGENT_CMD` |
| L9 | macOS Accessibility permission (seen when a click needs it: restoring a minimized window, split screen) | Split screen marked unavailable when the permission is missing. The board shows a notice then, and a different one when the Automation permission was denied | System Settings → Privacy & Security → Accessibility (Automation for the other); then restart whosup |
| L10 | Free port from `PORT` (4790) | Reported; whosup moves to the next free port by itself | `PORT` |

---

## Requirements

- [herdr](https://herdr.dev) 0.9.0 or newer, or herdr-core (the Herdr desktop app, or another app that runs its own core). Either one is enough; with both, both are read. With only herdr-core, use the [standalone install](#standalone-install-no-herdr). With neither, the one-line installer installs one for you (the Herdr app, the Ovis app or herdr)
- Node.js 22.13 or newer (`node:sqlite` without a flag); no bun, no build. Without it the installer on macOS and Linux offers to download whosup's own Node (with no terminal: only with `WHOSUP_INSTALL_NODE=1`); declined, it installs nothing and says, in one line, to install or update Node and run it again
- curl (the `start`, `status` and `open` actions use it for health checks on macOS and Linux; Windows uses Node's own `fetch`)
- macOS, Linux, or Windows 10/11 (PowerShell 5.1+, run in the desktop session; see [Windows](#windows)). The one-line installer and the standalone install are macOS and Linux only

---

## Not whosup

whosup is primarily an attention board that opens sessions in their native terminal or app. Its optional experimental session window also supports local input for herdr and herdr-core sessions, subject to the limits above; remote access is off by default and, when enabled, read-only except for the owner's own devices. Related tools: [ovis](https://github.com/devswha/ovis) and herdr-board.

## License

MIT — see [LICENSE](LICENSE).

---

<div align="center">

**Look once. Jump to the one that needs you.**

</div>
