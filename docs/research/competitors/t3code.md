# Competitor study: T3 Code (pingdotgg/t3code)

As of 2026-12-11. Primary source is a shallow clone of `main` at commit `0cd275a` (2026-12-10), including README, AGENTS.md, docs/user, docs/internals and package manifests. Issue data comes from the public GitHub search API (anonymous) and release notes from the GitHub releases page. Social and press coverage is thin and mostly second-hand. Anything not confirmed in the repo is marked (unverified).

Note on access: the `gh api repos/pingdotgg/t3code/...` endpoints were blocked in this sandbox. Repo contents came from `git clone`, and issues came from `api.github.com/search/issues`. digg.com, where most social reactions are summarised, could not be reached from the sandbox.

---

## 1. What it is

- **Tagline:** "The open-source control plane for coding agents." It is a GUI and server that drives the coding-agent harnesses you already have installed and signed into. It does not resell tokens. ("Bring your own subscription.") Source: https://github.com/pingdotgg/t3code (README), https://t3.codes
- **Owner:** T3 Tools Inc. (Theo Browne / "t3.gg", plus Julius and others). The repo was created 2026-02-08.
- **Scale:** about 96k stars, about 16.4k forks, about 4.9k open issues+PRs (1,786 open issues). Issue numbers have passed 51,000. AGENTS.md claims "over 500,000 users" (self-reported).
- **Version:** stable desktop/server **v0.1.15**. Nightlies **v0.1.16-nightly.2026121x** ship several times a day (for example `v0.1.16-nightly.20261211.6042`). Releases: https://github.com/pingdotgg/t3code/releases
- **Supported agents ("providers"):** Claude Code (via `@anthropic-ai/claude-agent-sdk` ^0.3.321), Codex (via Codex **app-server**, wrapped in the in-repo `effect-codex-app-server` package), OpenCode, Cursor, Grok Build, Google Antigravity, Kiro, Pi, Muse Code, fx, Qoder, and **any ACP agent**: a generic ACP adapter (`effect-acp`, `provider-acp`) plus the ACP Registry. You can switch models or providers mid-thread, and one agent can delegate to another (for example Claude hands a task to Codex).

### Architecture
- **Monorepo:** pnpm and the "vite-plus" (`vp`) toolchain, TypeScript, Effect (effect-ts) everywhere on the server, and Effect Schema for wire contracts (`packages/contracts`).
- **Server (`apps/server`):** a Node WebSocket/HTTP/SSE server. It owns provider processes, terminals (node-pty), Git, checkpoints, durable state and project files. Persistence uses **`node:sqlite`** (`~/.t3/userdata/statev2.sqlite`).
- **Event-sourced orchestration ("orchestration-v2"):**
  - The `Orchestrator` serializes commands and decides events without doing any I/O.
  - The `EventSink` commits events, projections, command receipts and outbox effects in **one DB transaction**, then notifies subscribers.
  - The `EffectWorker` runs side effects after commit and feeds results back in as commands.
  - The event log keeps a bounded replay window. Persisted projections are the source of truth.
  - Source: docs/internals/01_architecture.md
- **Checkpoints:** hidden Git refs, so snapshots never add commits to the user's branch. A rollback is refused before any file is touched if the provider cannot also roll back its conversation.
- **Provider adapters (`packages/provider-*`):**
  - Capability-driven: orchestration reads declared capabilities and never provider names.
  - "Never emulate missing permission modes."
  - Plan mode is hidden unless the provider produces plan cards.
  - Startup phases come from real protocol signals, not timers.
  - A bundled `model-manifest.json` makes offline startup possible.
  - Source: docs/internals/03_providers.md
- **Clients:**
  - **Desktop:** Electron 44 that bundles the server. It supports macOS, Windows (winget/scoop) and Linux (deb, AppImage, AUR, Nix), plus WSL mode.
  - **Web:** React 19 + Vite + TanStack Router, served locally by `t3` or hosted at app.t3.codes.
  - **Mobile:** React Native for iOS and Android (`apps/mobile`), plus a newer "Nitro UI" client (`apps/mobile-nitro`).
  - All clients share `packages/client-runtime` for connection and state.
- **CLI:** `t3` (`npx t3@latest`, `t3 up`, `t3 serve --lan`, `t3 pair`, `t3 workflow ...`, `t3 thread ...`, `t3 policy ...`).
- **Remote access:**
  - **T3 Connect:** a Cloudflare tunnel. T3's relay only coordinates; it does not proxy sessions. Up to 3 hosts are free.
  - LAN pairing links/QR, Tailscale HTTPS, and linked machines (peer environments).
  - Source: docs/user/remote-access.md, docs/internals/05_remote.md, 06_t3-connect.md

## 2. Feature list (as of v0.1.15/0.1.16 nightly)

**Threads and organisation**
- Threads per task, organised in a sidebar with Pinned / Active / Settled / Snoozed / Archive sections and a 5-second Undo.
- Agents can organise threads. You can start a thread without a project (scratch folders), move a thread between projects, and use multi-repo projects.
- **Same prompt to several models:** Shift-click models and each gets its own thread and worktree. "Background start" and "send and go to next" let you send without waiting.

**Git and worktrees**
- An optional per-thread **worktree**. The Diff pane shows turn changes, uncommitted changes, branch changes and the last 100 commits, with unified or split layout, find-in-diff, and inline review comments.
- One-button commit, push and open PR, with AI-written commit and PR text.
- A full PR review UI (comments, checks, reviewers, viewed-files sync, review guides in beta).
- Source control beyond GitHub: GitLab, Bitbucket, Azure DevOps, Forgejo and others. Issue trackers: Jira, Linear.

**Agent control**
- **Permission modes per thread:** Supervised, Auto-accept edits, Auto (provider-native auto review), and Full access. **The default for new threads is Full access.**
- Pushes that would run git hooks always prompt below Full access. A managed policy can cap the available modes.
- **Plan mode** produces proposed-plan cards (only where the provider supports it).
- **Queue vs Steer** follow-ups: you choose the default, `Ctrl+Enter` does the opposite action, and you can edit or send the queued message. Mobile queues messages offline.
- **Subagents and delegation:** subagent cards, approvals shown in the parent thread, cross-machine delegation, and "Goals" for Codex.
- **Portable handoffs:** when switching providers or forking, a budgeted slice of history is transferred (default cap 16k tokens, `T3CODE_CONTEXT_HANDOFF_TOKEN_CAP`). The rest is reachable through a thread-reading MCP tool.
- Claude-specific controls: auto-compact threshold, idle compaction before the prompt cache expires (Claude's cache lasts about 1 hour on subscriptions and 5 minutes on the API), and `/compact`.

**Composer**
- Rich Markdown with live styling (Tiptap) and messages up to 120k characters. Pastes of 32 KiB or more become file attachments automatically.
- Up to 100 attachments. Files can be up to 2 GiB over a local connection or Tailscale. Folders are attached by path.
- `$skill` invocation, thread and PR references, Cite (quote a reply), and voice input with local STT/TTS models.

**Workspace tools**
- An integrated terminal (node-pty, with a shell choice and fish support).
- A built-in browser with session import and preview, HTML/MCP-app "visual replies", SnapShots, PDF preview, and Devices (stream and drive iOS simulators and Android emulators or devices, also available to agents through `device_*` tools).

**Automation**
- **Scheduled tasks:** a prompt on a timer or webhook.
- **Workflows (Labs):** durable TypeScript/Effect scripts with steps, `ask` (human approval), schedules, webhooks, issue/PR triggers, and concurrency pools. Each step is checkpointed and survives restarts.
- An **MCP server for outside agents**: Claude Code, Codex and ChatGPT can drive T3 threads over OAuth, and MCP events can be sent to webhooks.

**Usage and limits**
- A Usage page with tokens, cache hit rate, **API-equivalent cost estimates**, custom model prices and model mapping.
- Pooled **subscription limits** across machines. Codex and Claude reset credits can be redeemed.
- A mobile widget. CLIProxyAPI hubs and custom HTTP quota sources are supported.
- Usage history is kept 92 days by default. Source: docs/user/usage.md

**Remote and multi-device**
- Desktop, web and phone all show the same threads. Mobile push notifications and an iOS Live Activity.
- Guest links, device approval, and a background service (systemd/launchd) for always-on hosts.

**Enterprise and operations**
- Managed policy (MDM/GPO JSON), secrets through 1Password, diagnostics, an activity log, opt-out telemetry, and a devcontainer.

**Keyboard and other**
- A keyboard-first design: command palette `mod+K`, configurable keybindings JSON with "when" conditions, find in thread, diff, PDF and browser, and iPad hardware-keyboard shortcuts.
- **i18n:** 11 languages: en, de, es, fr, ja, ko, pl, pt-BR, ru, sv, zh. **No Arabic, Hebrew or other RTL locale.**
- Themes and AI-driven UI customisation (nightly only, according to HackerNoon).

## 3. Why it feels fast (concrete engineering)

Performance is treated as a product pillar: AGENTS.md says "a dropped frame is a bug." The specifics:

1. **Server owns all state and clients are thin.** Clients subscribe to projections over one WebSocket per environment. A single connection "supervisor" owns retries, with jittered capped backoff, and probes the existing socket before reconnecting. Mobile races a fresh socket against the probe on resume. (docs/internals/09_connection-runtime.md)
2. **Wire budgets enforced in CI.** `transferBudgetV2.integration.test.ts`, `wireTransferBenchmark` (RX+TX over HTTP, SSE and WS, compressed and uncompressed) and `wireEfficiency.test.ts`. A bot comments on every PR with the thread-transfer report. (docs/internals/16_performance-regressions.md)
3. **Bounded windows.**
   - Cold opens and history pages have byte and row limits.
   - **Raw tool bodies are never sent on thread snapshots.** Command output, tool results and file-change bodies are fetched on demand.
   - Jumping far back in a long thread loads only the page around the target and leaves a "gap" instead of loading every row in between.
4. **Live command output bypasses the event store.** It goes to `CommandOutputHub` and is streamed only while the command row is expanded in a client. Their docs say routing output deltas through events "would flood the event store and stall every thread."
5. **Incremental shell sync.** The initial sidebar sends active rows only, without archived rows, idle subagents or old settled threads. Resumes send deltas, not snapshots.
6. **Persistent provider sessions with idle unload.** Provider sessions and processes stay warm (Codex app-server and the Claude Agent SDK session) and are unloaded after **2 minutes idle** (`DEFAULT_IDLE_TIMEOUT_MS`). The no-resume limit is 30 minutes and the maximum pin is 4 hours (`ProviderSessionManager.ts`). The trade-off is that issue #42123 reports the first turn after a pause takes **20–60 s** for long-context Codex sessions.
7. **Virtualised lists and render discipline.**
   - Lists are virtualised with `@legendapp/list`. Markdown is rendered in chunks.
   - React Compiler is used, and a lint rule (`no-unreasoned-state-sync`) forbids effects without a stated reason.
   - Guidance on V8 closure scopes keeps big components such as `ChatView` and `ChatComposer` from retaining old renders.
   - "No continuously repainting animations" (they peg the GPU on high-refresh displays). Panel animations are 0 ms by default and adjustable up to 400 ms.
8. **Benchmarks for every surface.**
   - `report:server`: CPU, wakeups, RSS, heap, first-request latency, scaling and soak, run against a fake Anthropic API and the real `claude` CLI.
   - `report:client`: headless Chromium driving thread switches. It measures paint (Event Timing), heap, DOM, renderer CPU while streaming, React commit and render counts per step, and CPU traces mapped to source.
   - `mobile:metrics`: Hermes heap, dropped frames, and tap-to-content latency.
   - All of them use alternating A/B runs with A/A noise floors.
9. **Startup work.**
   - Node **module compile cache** (`NodeModule.flushCompileCache`), persisted after startup because Windows force-kills on quit.
   - `profile:startup` CPU-profiles module load.
   - Native modules are never loaded on the Electron main-process startup path; crashy helpers run in isolated child processes or workers with deadlines.
   - The bundled model manifest allows offline start.
   - **No published cold-start numbers** (unverified).
10. **Persistence hygiene.** Indexes are used to seek event cursors instead of scanning. Log writes are async, serialized and rotated (sync appends stall the loop "especially on Windows"). Background settlement is coalesced per thread and ignores high-frequency deltas.
11. **Health checks are passive.** Probes never open sessions that would start MCP servers or hooks.

**Published numbers:** none for startup or latency. Limits are documented (120k-character messages, the 32 KiB paste threshold, 16k-token handoff cap, 2-minute idle unload, 92-day usage history, 60 webhook runs per minute).

## 4. Weaknesses and gaps

### Top open issues by reactions (2026-12-11; open issues: 1,786)
| # | Reactions | Title (abridged) |
|---|---|---|
| 41973 | 80 (95 comments) | Antigravity 1.5.16 breaks isolated token storage and usage limits |
| 47957 | 33 | Antigravity usage limits shown once per instance and per environment (duplicates) |
| 11458 | 28 | OpenCode Auto mode ignores user permission patterns and asks for everything |
| 26840 | 28 | Can't link machines on a LAN (pairing gives http:// only) |
| 30329 | 22 | delegate_task can't start a child in another local project |
| 27004 | 20 | Agent-launched thread on a linked environment hidden from the sidebar |
| 22966 | 14 | PR detail fails with fine-grained GitHub tokens |
| 17225 | 13 | macOS service updates require new privacy approvals for each version |
| 40083 | 13 | Claude threads show a sign-in notice for every plugin's MCP server |
| 26227 | 11 (35 comments) | Checkpoint capture hits the 30 s git timeout in large workspaces and never converges |
| 13987 | 10 | Codex turns reset sandbox network access in Auto modes |
| 24114 | 10 | `claude setup-token` instances never appear in Usage |
| 16833 | 8 | schedule_task can't set model or effort and silently ignores modelSelection |
| 6508 | 8 | New threads don't keep the last model and mode |
| 42123 | 5 (14 comments) | 2-minute idle release makes the first turn after a pause take 20–60 s on Codex |
| 4750 | 14 comments | connection-catalog.json written non-atomically every ~3 s; corruption bricks the app |
| 24486 | 15 comments | Codex shadow home splits SQLite from its WAL, corrupting state |

Sources: https://api.github.com/search/issues?q=repo:pingdotgg/t3code+is:issue+is:open&sort=reactions and https://github.com/pingdotgg/t3code/issues/<n>

### Windows quality (88 open issues with "Windows" in the title)
- **Terminal clipboard:** copying never works (#8361) and Ctrl+V sends ^V (#42686).
- **Codex sign-in:** fails without Developer Mode because of a symlink EPERM error (#14325).
- **Updater:** fails with "Failed to uninstall old application files" (#25450) and drops administrator rights after restart (#37655).
- **Rendering and CPU:** the window flickers over other windows while streaming (#39587), and the browser host GPU process busy-spins on about 5 cores (#18165).
- **WSL connectivity:** stuck connecting (#13738, #14393).
- **Notifications:** they don't auto-dismiss (#26341), and dismissing one steals focus (#44685).
- **Other:** SmartScreen warnings (#42998), Cortex XDR detection (#46883), multi-user machines break environment routing (#43136), and the desktop browser ignores the system proxy (#50675).

The overall pattern is that Windows is a second-class platform: macOS-first features (iOS simulators, Keychain) and a WSL-centred approach.

### Structural gaps relevant to Majarra
1. **Coding-only positioning.** The FAQ says "focuses on frontier coding agents," and Git or worktrees unlock "the best features." There are no general-assistant, office or "bots/teams/rooms" concepts. Scratch threads exist but are secondary.
2. **No Arabic or RTL.** There are 11 locales and no `ar`. The web UI uses physical Tailwind classes (`pl/pr/ml/mr/left/right`: about 410 occurrences versus about 310 logical `ps/pe/ms/me/start/end`). RTL handling exists only in a few mobile components.
3. **No local models.** The FAQ answers "Does T3 Code support local models? No." Ollama works only for titles and commit text. Pure API-key accounts are supported through provider instances and env vars (OpenRouter through Claude Code), not as a first-class chat.
4. **Cost is an estimate.** The Usage page reports "API-equivalent" estimates built by scanning agent history files. It is not an exact per-message ledger. It is gated behind per-agent "usage access" permission, has known gaps (setup-token accounts, Codex archived sessions, duplicate Antigravity rows), and excludes text-generation runs.
5. **Unsafe default.** New threads default to **Full access**. Safety relies on provider-native modes; T3 deliberately does not add its own approval layer ("never emulate").
6. **No OS or desktop control.** "Devices" means mobile simulators and emulators. A browser pane exists, but there is no approval-gated Windows PC control.
7. **No cross-thread memory.** The product relies on each provider's own memory and CLAUDE.md files; no memory feature is documented (unverified absence). Context handoffs are truncated to 16k tokens by default.
8. **Complexity and clutter.** The product spans 10+ providers, 3 clients, workflows, PR review, devices, voice and policy. Social summaries mention "UI clutter," "disruptive restarts," and "an unnecessary wrapper" (Digg summaries, unverified). Nightly churn is several builds a day.
9. **Idle unload latency.** Provider processes are released after 2 minutes, so the first turn after a pause pays a cold start (20–60 s reported on long Codex contexts).
10. **Remote and pairing friction** dominates the issue tracker: LAN links over http only, T3 Connect disconnects, multi-environment duplicates.
11. **Scheduling is powerful but developer-oriented.** Workflows are TypeScript and Effect code in `~/.t3/workflows` and are Labs-gated. Scheduled tasks can't choose model or effort (#16833).
12. **Contribution model.** "Limited review capacity"; feature requests go to Discussions.

### Social and press (thin)
- **Reception is mixed** in Digg summaries of X posts. Praise covers performance, defaults, multi-machine control and the sidebar. Criticism covers bugs, UI clutter, disruptive restarts and "wrapper" accusations. One user preferred Claude Code's own UI. https://digg.com/tech/35i2arg8 , https://digg.com/tech/14rflh3u (not fetchable from the sandbox; seen only as search summaries, unverified)
- **Disputed low score:** Theo says a reviewer who scored T3 Code low was on an old version and later revised. Only Theo's account is available (unverified). https://digg.com/ai/xtkabvmn
- **HackerNoon test of AI UI customisation**, covering what worked and what broke: https://hackernoon.com/i-tested-t3-codes-ai-powered-ui-customization-heres-what-worked-and-what-broke
- **GitHub Trending:** repeated appearances in Oct–Nov 2026, according to aggregators: https://aitoolly.com/ai-news/article/2026-11-03-t3code-trends-on-github-analyzing-the-emerging-open-source-repository-by-pingdotgg
- No substantive Reddit or HN thread was found.

## 5. Licence and business model
- **MIT licence** for the source code only. Copyright 2026 T3 Tools Inc.
- **Trademark policy:** strict. Forks must rebrand and say they are unofficial; T3 says violations are "pursued to the full extent of the law." https://github.com/pingdotgg/t3code/blob/main/TRADEMARK.md
- **The app is free.** Users pay their own providers.
- **Monetisation is indirect:**
  - **T3 Connect** is free for 3 host machines. Linking a paid **T3 Chat** subscription raises the limit: Pro allows 10 machines and Premier allows 100.
  - Funnel into T3 Chat and Theo's audience.
  - Managed policy suggests an enterprise angle (unverified).
- **Telemetry:** product usage events (provider, model, token totals; no prompts) are on by default and can be turned off. Relay diagnostics are sent to Axiom.
- **ToS stance:** no automatic multi-account switcher, to avoid provider bans. The FAQ says the Claude 5-hour-limit drain discrepancy was fixed in v0.1.7.

## Key source URLs
- Repo and README: https://github.com/pingdotgg/t3code
- AGENTS.md: https://github.com/pingdotgg/t3code/blob/main/AGENTS.md
- Architecture: https://github.com/pingdotgg/t3code/blob/main/docs/internals/01_architecture.md
- Providers: https://github.com/pingdotgg/t3code/blob/main/docs/internals/03_providers.md
- Connection runtime: https://github.com/pingdotgg/t3code/blob/main/docs/internals/09_connection-runtime.md
- Performance: https://github.com/pingdotgg/t3code/blob/main/docs/internals/16_performance-regressions.md
- i18n: https://github.com/pingdotgg/t3code/blob/main/docs/internals/14_i18n.md
- Usage: https://github.com/pingdotgg/t3code/blob/main/docs/user/usage.md
- Permission modes: https://github.com/pingdotgg/t3code/blob/main/docs/user/permission-modes.md
- Workflows: https://github.com/pingdotgg/t3code/blob/main/docs/user/workflows.md
- Portable handoffs: https://github.com/pingdotgg/t3code/blob/main/docs/user/portable-handoffs.md
- FAQ: https://github.com/pingdotgg/t3code/blob/main/docs/user/faq.md
- Releases: https://github.com/pingdotgg/t3code/releases
- Site: https://t3.codes , https://app.t3.codes
