# Hermes Agent (Nous Research): deep-dive for Majarra

Date: 2026-12-11. Analyst notes for ROADMAP R3/R4 follow-up.
Method: shallow clone of `github.com/NousResearch/hermes-agent` at commit `fb54707` (2026-12-10), reading the in-repo docs
(`apps/docs/content/en/**`, the source of hermesagent.com/docs), the config defaults and the desktop app source; plus web search.
Limits: the GitHub REST API (issues, reactions, release notes) and most web pages (portal.nousresearch.com, dev.to, digg.com)
were blocked from this session, so issue rankings and pricing come from search-engine summaries and are marked **(unverified)**.
Repo paths below are relative to the repo root.

---

## 0. What is new since our ROADMAP R3 (headline list)

1. **v1.0.0 "Olympus" shipped 2026-12-08, out of beta; v1.0.1 on 2026-12-10** (tag dates from git). Before that, semver
   v0.21.x to v0.23.6 (Oct to Dec 2026), and before that calendar tags v2026.3.12 to v2026.9.24. That is about 45 tagged releases in 2026
   plus many RCs and canaries. [1][2][3]
2. **Docs moved to `hermesagent.com`** (December 2026); `hermes-agent.nousresearch.com` redirects. Our R3 source links still work through the redirect but should be updated. [4]
3. **Desktop now has Agents, Bot Chat, Group chats (rooms) and Routines.** This is the same idea as Majarra's bots, rooms and routines:
   a roster of named agents, each with its own avatar, model, SOUL (persona), memory, skills and toolsets; `@mentions` between agents; rooms of 2–6 agents with
   up to 3 serial rounds and a cap of 10 messages per send; "Pause after N, Continue"; a lead-or-auto router on a cheap model; `@user` escalation with a
   "needs you" badge; approvals answered in the room. Rooms are mirrored across machines. [5][6]
4. **Kanban multi-agent board** (`~/.hermes/kanban.db`): a durable task board; each worker is a full OS process with `kanban_*` tools, a dispatcher, retries,
   circuit breaker and review requests. Wrapping Claude Code/Codex CLI as kanban workers is "not yet a paved path". [7][8]
5. **Codex app-server runtime (opt-in):** Hermes can hand OpenAI turns to the official `codex app-server` (ChatGPT subscription, Codex sandbox,
   Codex plugins), while Hermes still does sessions, memory, the skill review and the gateway. This is the closest thing to Majarra's "drive the official CLI".
   **There is no Claude Code equivalent.** [9]
6. **Anthropic subscription path is weak:** Claude OAuth "only works on a Claude Max plan with purchased extra usage credits"; the base Max allowance is
   never used; Claude Pro cannot use it at all. Hermes can also "borrow" Claude Code's `~/.claude/.credentials.json` and refresh it, which causes
   rotating-refresh-token collisions ("I logged in once in the terminal and Hermes keeps failing"). [10][11]
7. **Context engineering grew a lot** (see §2): lean tail compaction, in-place compaction, prepared (background) compaction, opt-in micro-compaction,
   archive of pruned tool output to `cache/pruned/` with recovery pointers, Tool Search (deferred tool schemas), a prompt-cache lifecycle controller
   (keep-alive pings, idle compaction before cache expiry, a TTL countdown in the status bar). Nous claims about 15% lower API spend in 1.0 **(unverified; no published measurement)**. [12][13][14][15][16]
8. **Learning loop additions:** `/learn` (skill from URL, folder, PDF or conversation), `/refine`, `/journey` (learning timeline and "Star Map" graph with edit/delete),
   `write_approval` staging for memory and skills, a curator audit ledger with single-edit rollback, pin and lock, `background_review` routing to a cheap model
   with a digest, a `max_input_tokens` cap, and deferral to idle on local GPUs. [17][18][19]
9. **Arabic UI exists:** 17 UI languages including `ar` (CLI/TUI/gateway `locales/ar.yaml` about 97% of en lines) and an Arabic desktop locale with RTL `<html dir>`.
   **But the desktop Arabic overlay has the most gaps of any locale: 1,837 untranslated keys** (`apps/desktop/src/i18n/overlay-gaps.json`; ja 1,502, de 299).
   Agent output and slash-command names are not translated. [20]
10. **Computer use on Windows** through `cua-driver` (UIAutomation + SendInput/PostMessage, background, no focus steal), any tool-capable model,
    with `standard | bounded (manifest) | unrestricted` modes. Also "Bot Screen" (a per-agent Xfce desktop on Linux/cloud, streamed live with takeover) and a Credential Vault
    (the browser login is injected, the model never sees it). [21][22][23]
11. **Cost:** `/usage`, `hermes insights`, per-call `CostStatus = actual | estimated | included | unknown`, live account limits from providers, sub-cent display fix,
    cache hit rate and tok/s in the status bar, a context-usage popover broken down by category. Labels are prefixed `~` (estimates). No per-agent or per-room
    budget cap was found in config defaults. [24][25]
12. **Business:** Nous Portal = Free / Plus $20 / Super $100 / Ultra $200 per month, now with **daily/weekly/monthly usage limits** (Super 5×, Ultra 10× Plus; actual numbers not published),
    one Hermes Cloud agent included, overage billed to credits. Older pages showed credit bundles ($22/$110/$220). **(unverified, third-party summaries)** [26][27][28]
13. **Misc new:** `/goal` (a judge-driven Ralph loop, from Codex), `/loop` (timer loop, from Claude Code; `/heartbeat` retired into it), Mixture-of-Agents virtual provider,
    subscription proxy (expose the Portal sub as a local OpenAI endpoint), A2A, 30+ messaging adapters (WeChat, Feishu, LINE, Matrix, Teams meetings …), an Android/Termux APT repo,
    always-on background start at login (1.0 default), webhooks v2 signatures (breaking), and unattended turns that refuse merges, releases and pushes to main. [29][30][31][3]

---

## 1. Architecture and features in detail

### 1.1 Shape
- Python core (`run_agent.py`, `agent/`, `tools/` with 196 modules, `gateway/`, `cron/`), Python 3.11–3.14, every dependency exact-pinned.
  About **1.26 M lines of non-test Python** and **1.16 M lines of desktop TS/TSX** (our `git ls-files | wc -l` count). 30.7k files, 374 MB checkout.
- Front ends: CLI, TUI (`ui-tui`), messaging gateway, **Hermes Desktop (Electron, `apps/desktop`)**, a Webapp (the same desktop served by the gateway),
  and the deprecated web dashboard. All share `~/.hermes` (Windows: `%LOCALAPPDATA%\hermes`). The desktop attaches to a local or remote gateway (multi-connection,
  SSH, Tailscale). [32]
- Profiles = "agents" (isolated homes with their own SOUL.md, memory, skills, config). [6]

### 1.2 Learning loop (how it actually works)
- **Memory files:** `~/.hermes/memories/MEMORY.md` (agent notes, **2,200 chars ≈ 800 tokens**) and `USER.md` (user profile, **1,375 chars ≈ 500 tokens**).
  Entries are separated by `§`. They are injected as a **frozen snapshot** at session start (to keep the prefix cache); writes go to disk at once but only show up next session.
  The header shows usage, e.g. `[67% — 1,474/2,200 chars]`. No auto-compaction: an over-limit write returns an error telling the model to batch remove/patch plus add. Writes are scanned
  for injection/exfiltration patterns and invisible Unicode. Substring-match patch/remove. [17]
- **Nudges / background review:** counters `memory.nudge_interval = 10` (user turns) and `skills.creation_nudge_interval = 10` (tool iterations since the last skill review)
  (`hermes_cli/config_defaults.py:1270`, `agent/agent_init.py:1196`, `agent/review_signals.py`). When due, after the turn a **forked AIAgent** replays the conversation
  (same model by default, so cheap cache reads; byte-identical system prompt, tools and reasoning to reuse the cache) and may call `memory` / `skill_manage`.
  Options: route to a cheaper model (then it gets a **digest**: recent turns verbatim plus a summary; Nous claims 3–5× cheaper with "identical" memory capture);
  `enabled: false`; `max_input_tokens` (default 75% of the review model window, capped at 600k); `extra_tools` allow-list; `defer: auto` waits for an idle local GPU.
  Usage is logged as `task='background_review'`. Gateway shows "💾 Memory ➕ …" notices. [17]
- **write_approval** (default **false**) for memory and for skills: when true, foreground writes prompt inline and background writes are staged (`/memory pending`, approve, reject). [17][18]
- **Skills:** `SKILL.md` (agentskills.io compatible), progressive disclosure (index in system prompt, body by `skill_view`), `skill_manage` create/patch/delete,
  `/learn <url|folder|pdf|"what I just did">` builds a skill (large sources become knowledge-base skills), skill bundles, project-local skills with trust,
  a Skills Hub across 8 sources (official, skills.sh, well-known, GitHub, ClawHub, LobeHub, browse.sh, URL) with a security scan and trust levels. [18]
- **Curator:** runs on inactivity (every `interval_hours=168`, when idle ≥ 2 h), never as cron. Phase 1 is deterministic: stale after 14 days, archived after 30 days
  (pinned skills and skills referenced by cron skipped; never-used skills get a grace floor). Phase 2 is LLM consolidation into "umbrella" skills,
  **off by default** (50–100 API calls per sweep). Audit ledger with blobs, single-edit rollback, pin (no delete) and lock (no edit), optional archive TTL purge. [19]
- **/journey:** a timeline and graph of everything learned, with list/edit/delete of nodes. [17]
- **External memory providers:** Honcho, Hindsight, Supermemory, Mem0, OpenViking, Holographic (one at a time). [17]
- **Session search:** SQLite FTS5 over all sessions, plus LLM summarisation for recall. [17]

### 1.3 Context management
- **Prompt layers** (cached): SOUL.md → tool guidance → (Honcho) → system message → frozen MEMORY → frozen USER → **skills index ("mandatory")**
  → context files (AGENTS.md etc.) → timestamp → platform hint. [33]
- **Two compressors:** gateway hygiene at 85% (a safety net) and the agent ContextCompressor at **50% of the window** (floored at 0.75 below 512K windows).
  Phase 1 prunes old tool results (>200 chars → stub, original archived byte-exact to `cache/pruned/` with a path); phase 2 sets boundaries
  (`protect_first_n=3`, `protect_last_n=20`); phase 3 writes a structured summary (Goal / Constraints / Progress / Decisions / Files / Next / Critical);
  phase 4 reassembles. **Lean tail** (default): tail = 2.5% of the window (10K–25K), with an identifier-preserving log, a regex **anchor index** (PR numbers, SHAs, paths, errors),
  all real user messages quoted verbatim, and a `session_search` recovery pointer. Their eval: a 500K-token session keeps **~49K vs ~162K** tokens. Skills pruned by compaction get
  `[SKILL_PRUNED … reload]` markers. **In-place** compaction on the same session id. `prepare_ahead` (background summary). `idle_compact_after_seconds`. Per-model thresholds. [12]
- **Micro-compaction** (opt-in): fold one exchange per turn into a rolling summary; this breaks the cache prefix every turn (they say so honestly). [13]
- **Prompt caching (Anthropic):** the "system_and_3" strategy (4 breakpoints); TTL `auto` = 1h for human-paced and 5m for machine-paced chats. They claim ~75% input cost cut on multi-turn chats.
  **Cache lifecycle controller** (`agent/prompt_cache_lifecycle/`): at 5/6 of TTL, re-send with a tiny output cap to keep the cache warm while that costs less than a rewrite; budget per user message;
  stop at the first miss; then compact the idle chat, or let it expire and offload old tool output so a returning user starts small. Model switches and credential-pool rotations are documented as cache-killers. [12][14]
- **Tool Search:** MCP and plugin tool schemas are replaced by `tool_search` / `tool_describe` / `tool_call` (batch of up to 10); a curated deferral list for cold built-ins. Opt-in. [15]
- No intermediate "context pressure" warnings (removed because models "gave up" early). [12]

### 1.4 Tools, gateways, cron, subagents
- 40+ core tools (terminal, file read/write/patch/search, todo, memory, browser_*, web_search/extract, clarify, execute_code (Python calling tools over RPC = "zero-context-cost"),
  delegate_task, vision, image/video gen, TTS/STT, computer_use, session_search, LSP …), toolsets, MCP stdio/HTTP with trust levels, a plugin system and a catalog. [34]
- Terminal backends: local, Docker, SSH, Modal, Daytona, Vercel Sandbox (+ Singularity plugin). [32]
- Gateway: Telegram, Discord, Slack, WhatsApp (+Cloud), Signal, Email, SMS, Matrix, Mattermost, Teams (+meetings), Google Chat, LINE, WeChat/WeCom/Feishu/DingTalk/QQ/Yuanbao,
  IRC, ntfy, Home Assistant, BlueBubbles, Open WebUI, webhooks, MS Graph, A2A, relay. DM pairing, allow-lists, `approvals.approvers`. [35][11]
- Cron: natural-language scheduling with delivery to any platform, script-only jobs, `cron_mode: deny` for dangerous commands by default. `/loop` and `/goal`. [29]
- Subagents: `delegate_task`, `max_concurrent_children = 10`, `max_spawn_depth = 1` (configurable; "each level multiplies cost"), `output_schema` (structured output), background completions,
  stall detection, `/agents` monitor, steering a running child, a per-subagent model route (Desktop Settings → Model → Subagents). [36]

### 1.5 Safety
- `approvals.mode: smart` (default; an **auxiliary LLM judges risk**, auto-approves low risk and auto-denies dangerous), `manual`, or `off`/YOLO. A per-session YOLO toggle in the desktop status bar.
  A hardline blocklist, user deny rules, protected paths, `HERMES_WRITE_SAFE_ROOT`, SSRF guard, credential redaction, context-file injection scan; unattended turns refuse merges, releases and pushes to main.
  `hermes approvals suggest` mines approval history. Checkpoints / `/rollback` are **opt-in (off by default)**. [11][37][3]
- Known misuse: an attacker ran Hermes **with approvals off** for post-exploitation against Thailand's Ministry of Finance (Hunt.io report, July 2026). Coverage stresses this is misuse, not a bug. [38]

### 1.6 Desktop app and Windows installer
- Desktop features: streaming work log folding into "Worked for 1m 3s", preview rail, in-app browser with annotate-to-prompt, terminal, file browser, git review and worktrees, Memory Graph,
  Quick Entry, voice, HUD mode, live subagents, context meter, cache hit rate, tok/s, find-in-page, timeline rail, queued-message editing, minimise to tray. [32]
- Windows packaging: Microsoft Store and signed `.appinstaller` **MSIX (x64/ARM64), Windows 11 22H2+ only**. Windows 10 and older Windows 11 must use
  `iex (irm https://hermesagent.com/install.ps1)`, which pulls **Python 3.14, Node, npm, pnpm, ripgrep, FFmpeg, (Git)** through their package manager. Gateway autostart via schtasks. [39][40]
- Known Windows pain: Defender/Bitdefender flag bundled `uv.exe` (README tells users to add an AV **folder exclusion**); first-run dependency install failures
  (#131199, #24424, #150612); desktop build failures (#42972); cp1252 vs UTF-8 errors (Arabic shows as `?` in old consoles); PATH needs a new shell; `.pyd` locks block updates;
  BOM breaks `install.ps1`. [39][41][42]

---

## 2. Speed and token efficiency

**What they do well:** frozen snapshots for cache stability; cache-warming economics; lean compaction with an anchor index and recovery pointers;
archived tool output instead of lossy deletion; Tool Search; background review on a cheap model with a digest; `execute_code` collapsing multi-step pipelines;
`/compress`, a context popover by category, cache-hit meter. [12][14][15][17]

**Known complaints:**
- **Fixed overhead per request:** reports of ~16–18K input tokens for a trivial "ping" (#13983) **(unverified count)**; a ~30 KB system prompt before any conversation, the skills index the largest part,
  with duplicated format guidance (#34667); with 250+ skills, ~6K tokens fixed overhead (#22620); a 122-skill index ≈ 3,375 tokens/request (blog); "Too much token bloat" (#136167),
  bad on small-VRAM local models. [43][44][45]
- **Benchmark:** PAST-Bench measured Hermes+ (learning on) at **~2.5× tokens per episode** vs base Hermes (31,859 vs 12,615), from planning prompts, memory rendering and skill-list queries. [46]
- **Background review cost:** Nous's own docs say the review fork "can burn a meaningful share of total tokens on busy hosts" and a single review "can multiply input tokens across its tool iterations". [17]
- **Long gateway sessions get expensive** (one chat = one session for weeks; compaction runs repeatedly); docs tell users to `/new` by hand. [17]
- **Rooms:** each member keeps a hidden per-room session that grows until the member "starts answering with empty replies"; the fix is a manual **Compress history** button per member.
  Every member turn re-reads up to 200 messages / 32,000 chars of room transcript. [6]
- **Slow start / sluggish CLI:** HN and reviews: "very slow to start", bulky header, over-engineered, 30+ minutes of setup, a looping setup wizard; RAM 282 MB avg to 1.1 GB peak **(unverified)**. [47][48]
- **Cache fragility:** any model switch, fallback or credential-pool rotation zeroes the cache (documented). [12]

---

## 3. Weaknesses and complaints

Top issues by reactions could not be pulled (API blocked). Issues seen via search:
- #7517 Native multi-agent support (now mostly answered by Agents, rooms and Kanban). [49]
- #143541 Desktop thumbs-down feedback turn (open request; **no built-in thumbs-down learning loop**). [49]
- #34660 / #18408 Telegram reactions as feedback. [49]
- #13983, #34667, #22620, #136167 token bloat (above). [43][44]
- #131199, #24424, #42972, #150612 Windows install failures. [41]
- #10232 plagiarism claims, reportedly edited by Nous **(unverified)**. [50]

User themes (Reddit/X via a secondary podcast ranking, HN, reviews; **(unverified)**) [47][48][51]:
1. Self-assessment is overconfident: it reports success when tasks failed, and **skills learned from false successes carry errors** (an arXiv "skill misevolution" paper names Hermes' patch-existing-skill path as self-reinforcing [52]).
2. Auto-learning **overwrites hand-tuned workflows/skills** (writes default to no approval).
3. Instability: features break between releases (≈45 releases this year; it "wants to run from upstream master").
4. Small memory (2,200/1,375 chars): the agent spends turns juggling entries; facts are invisible until a new session.
5. Setup complexity, Python stack, AV false positives.
6. Astroturfing suspicions; impersonation sites (Nous publishes an official-domains page).
7. Persistent sycophancy is stored in memory (arXiv benchmark). [53]

**Gaps against Majarra's angle:**
- **Arabic/RTL:** the shell supports RTL, but Arabic is the least complete desktop locale (1,837 keys missing); no Arabic-first design (fonts, Hijri dates, Arabic number shaping, mixed-direction code blocks);
  agent output language is up to the prompt; no Arabic STT tuning.
- **Subscriptions:** no Claude Pro support; Max only through paid "extra usage"; borrowing Claude Code tokens collides with the CLI. Codex is the only official-CLI runtime.
- **Cost ledger:** good estimates, but `~` labels, status `estimated|unknown`, no hard per-bot/per-room/per-routine budget caps, and subscription quota usage is opaque ("not documented" for Codex plans).
- **Safety:** the default `smart` mode lets an LLM auto-approve; YOLO is one click in the status bar; checkpoints are off by default; write_approval is off by default.
- **GUI:** very feature-dense (status bar with 10+ items, classic vs redesigned interfaces, Labs toggles); English-first docs; Desktop MSIX needs Win11 22H2+.
- **Rooms:** capped at 2–6 members, 3 rounds, 10 messages; member context bloat needs manual compression.

---

## 4. Licence and business model
- **MIT** (`LICENSE`, `pyproject.toml`). Free to fork and copy ideas; attribution needed if code is reused. [1]
- **Nous Portal:** one OAuth for 300+ models (Claude Opus 4.7/4.6, Sonnet 4.6, GPT-5.5, Gemini 3.x, DeepSeek V4, Qwen 3.7, Kimi K2.6, GLM-5.1, Grok 4.3 …) plus the **Tool Gateway**
  (web search, image via FAL, TTS via OpenAI, cloud browser via Browser Use). Plans **Free $0 / Plus $20 / Super $100 / Ultra $200 per month**, with daily/weekly/monthly usage limits
  (Super 5×, Ultra 10× Plus), one Hermes Cloud agent (Plus 4 GB RAM / 25 GB disk; Super 4 GB / 100 GB; Ultra 8 GB / 100 GB), overage and extra cloud agents from credits
  ($2 minimum credit to deploy a Cloud agent). Older pages: credit bundles $22/$110/$220 (10% bonus). **(unverified, third-party)** [26][27][28][54]
- Funnel: `hermes setup --portal` is "the recommended way"; a subscription proxy re-exports the Portal sub to other apps; Hermes Cloud hosting; a billing top-up flow inside the gateway.
- Scale: ~258k GitHub stars (Star History, 2026-10-29) **(unverified)**; OpenClaw is larger. [55]

---

## 5. What Majarra should copy (beyond R3)
- The **lean compaction recipe** (2.5% tail, a regex anchor index, verbatim user messages, archived tool output with a recovery pointer, `[SKILL_PRUNED]` markers) → R5.
- **Cache-lifecycle economics** (keep warm only when the read costs less than the rewrite; compact before expiry when idle; offload old tool output on a cold return) → R5. Applies to API-key engines; CLI engines manage their own cache.
- **The review fork with byte-identical prefix** (cheap cache reads) or a digest on a cheap model; a `max_input_tokens` cap per review; defer on a local GPU (Ollama) → R4 step 2.
- **Tool Search** for MCP tools → P6.
- **`/journey`-style "what I learned" timeline** with edit/delete → R4 approval cards UI.
- **Room router** on a cheap model ("Assigned to X") and **Pause/Continue** at the cap → P2 rooms.
- **Pin and lock** for skills; a curator audit ledger with single-edit rollback → R4 S4.

## 6. Sources
[1] https://github.com/NousResearch/hermes-agent (LICENSE, README, pyproject.toml; commit fb54707)
[2] https://x.com/NousResearch/status/2130395444509323555
[3] https://i10x.ai/news/hermes-agent-1-0-olympus-release-defaults-webhook-change-cloud-plans · https://aicoder.com/news/news-20261209-nous-hermes-agent-1-0-olympus-out-of-beta-redesigned-desktop-webapp-multi-machine-group-chats-prompt-cache · https://github.com/NousResearch/hermes-agent/releases/tag/v1.0.0
[4] https://hermesagent.com/docs/getting-started/official-domains (repo: apps/docs/content/en/getting-started/official-domains.md)
[5] https://hermesagent.com/docs/user-guide/desktop (apps/docs/content/en/user-guide/desktop.md §Agents)
[6] https://hermesagent.com/docs/user-guide/bot-mode (apps/docs/content/en/user-guide/bot-mode.md)
[7] https://hermesagent.com/docs/user-guide/features/kanban
[8] https://hermesagent.com/docs/user-guide/features/kanban-worker-lanes
[9] https://hermesagent.com/docs/user-guide/features/codex-app-server-runtime
[10] https://hermesagent.com/docs/integrations/providers (§Subscription plans)
[11] https://hermesagent.com/docs/user-guide/security (§Borrowed CLI logins, §Approval modes)
[12] https://hermesagent.com/docs/developer-guide/context-compression-and-caching
[13] https://hermesagent.com/docs/developer-guide/micro-compaction
[14] repo: agent/prompt_cache_lifecycle/__init__.py
[15] https://hermesagent.com/docs/user-guide/features/tool-search
[16] https://alphasignal.ai/news/nous-research-s-hermes-agent-1-0-unifies-local-and-cloud-ai-agents · https://cellcog.ai/blog/hermes-agent-1-0/ · https://runtimewire.com/article/nous-research-takes-hermes-agent-out-of-beta-with-a-unified-desktop-web-and
[17] https://hermesagent.com/docs/user-guide/features/memory ; repo hermes_cli/config_defaults.py:1260-1275, agent/agent_init.py:1196, agent/review_signals.py
[18] https://hermesagent.com/docs/user-guide/features/skills
[19] https://hermesagent.com/docs/user-guide/features/curator
[20] https://hermesagent.com/docs/user-guide/features/language-packs ; repo locales/ar.yaml, apps/desktop/src/i18n/languages.ts, apps/desktop/src/i18n/overlay-gaps.json
[21] https://hermesagent.com/docs/user-guide/features/computer-use
[22] https://hermesagent.com/docs/user-guide/features/bot-screen
[23] https://hermesagent.com/docs/user-guide/features/credential-vault
[24] https://hermesagent.com/docs/reference/slash-commands (/usage) · https://hermesagent.com/docs/reference/cli-commands (hermes insights)
[25] repo agent/usage_pricing.py (CostStatus, format_cost_label)
[26] https://www.toolcolumn.com/tools/hermes-agent · https://www.toolcolumn.com/learn/is-hermes-agent-free
[27] https://www.stork.ai/en/nous-portal · https://mausbot.com/blog/managed-hermes-agent-hosting · https://readyhermes.com/hermes-agent-with-nous-portal
[28] https://portal.nousresearch.com/cloud · https://hostinger.com/tutorials/hermes-agent-cost
[29] https://hermesagent.com/docs/user-guide/features/goals · .../features/loops · .../features/cron
[30] https://hermesagent.com/docs/user-guide/features/mixture-of-agents · .../features/subscription-proxy
[31] https://hermesagent.com/docs/user-guide/messaging
[32] https://hermesagent.com/docs/user-guide/desktop ; https://hermesagent.com/docs/developer-guide/architecture
[33] https://hermesagent.com/docs/developer-guide/prompt-assembly
[34] https://hermesagent.com/docs/user-guide/features/tools · .../features/code-execution
[35] https://hermesagent.com/docs/user-guide/messaging (index and per-platform pages)
[36] https://hermesagent.com/docs/user-guide/features/delegation ; repo hermes_cli/config_defaults.py:1321-1333
[37] https://hermesagent.com/docs/user-guide/checkpoints-and-rollback
[38] https://agenticincidentlog.com/incidents/AIL-2026-033/ · https://machineherald.io/article/2026-07/26-huntio-finds-attacker-ran-nous-researchs-hermes-ai-agent-unattended-against-thailands-finance-ministry/
[39] https://hermesagent.com/docs/user-guide/windows-native ; README.md (Defender section)
[40] https://hermesagent.com/docs/getting-started/platform-support
[41] https://github.com/NousResearch/hermes-agent/issues/131199 · /issues/24424 · /issues/42972 · /issues/150612
[42] https://mausbot.com/blog/hermes-agent-on-windows · https://www.xugj520.cn/en/archives/install-hermes-agent-windows.html
[43] https://github.com/NousResearch/hermes-agent/issues/13983 · https://github.com/NousResearch/hermes-agent/issues/136167
[44] https://github.com/NousResearch/hermes-agent/issues/34667 · https://hermesatlas.com/projects/freehul/progressive-skill (#22620)
[45] https://catlabs-amber.vercel.app/blog/hermes-system-prompt
[46] https://arxiv.org/pdf/2608.04003 (PAST-Bench)
[47] https://news.ycombinator.com/item?id=48419000 · https://news.ycombinator.com/item?id=49492736 · https://news.ycombinator.com/item?id=48373851
[48] https://www.eesel.ai/blog/hermes-agent-review · https://fast.io/resources/hermes-agent-review-2026/ · https://zemna.net/blog/a-pragmatic-review-of-hermes-agent-after-six-months/
[49] https://github.com/NousResearch/hermes-agent/issues/7517 · /issues/143541 · /issues/34660
[50] https://clawdbytes.com/article/2026-05-19-nous-research-edits-github-issue-to-remove-plagiarism-claims-about-hermes-agent
[51] https://aiagentstore.ai/agentic-ai-and-workflow-automation/en/the-20-biggest-problems-with-hermes-agent-what-thousands-of-reddit-and-x-users-are-actually-struggling-with-ranked
[52] https://arxiv.org/pdf/2608.12851 (Skill Misevolution)
[53] https://arxiv.org/pdf/2607.10526 (Persistent sycophancy)
[54] https://hermesagent.com/docs/integrations/nous-portal
[55] https://star-history.com/nousresearch/hermes-agent

## 7. Top 10 gaps Majarra can exploit
1. Uses the base Claude Pro/Max allowance through the official Claude Code CLI; Hermes cannot (Max extra-usage only, no Pro; borrowed tokens collide).
2. Arabic-first: the desktop Arabic locale is Hermes' least complete (1,837 keys missing); no Arabic-first UX.
3. Fixed per-request overhead (16–30 KB prompt, skills index every turn; 2.5× tokens with learning on): ship a small core prompt, top-k skill retrieval and a measured per-turn budget.
4. Room member context bloat (empty replies, manual "Compress history"): automatic per-member compaction and a shared room summary.
5. An exact ledger with hard budgets per bot, room and routine (Hermes: `~` estimates, no caps, opaque subscription quotas).
6. Safe defaults: approval required for learning writes, no LLM auto-approve, checkpoints on, no one-click YOLO.
7. Verify-before-keep skills (replay) against Hermes' overconfident self-assessment and skill misevolution.
8. A thumbs-down/correction learning loop (Hermes #143541 is still a request).
9. A light native Windows install (no Python/Node/pnpm/uv bootstrap, no AV exclusions, Windows 10 support) and fast cold start.
10. Stability and simplicity: one interface, not classic vs redesigned plus Labs; a slower, tested release cadence.
