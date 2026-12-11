# COMPETITORS.md — gap study and how Majarra wins

Owner: Architect. Date: 2026-12-11. Status: **decided 2026-12-11** (§6 answers recorded as D21–D24 in PLAN §9; tasks in TASKS.md Phase 1.5).
Full reports with sources: [`docs/research/competitors/`](research/competitors/). Facts the researchers could
only see in search snippets (many vendor sites were blocked from the research sandbox) are marked *(unverified)* there.

---

## 1. Positioning change

Arabic-first is **not** the headline any more. People who already pay for Claude, ChatGPT or Grok work in English,
so language does not make them switch. Arabic stays a full, first-class second language (RTL is already built),
but the reasons to choose Majarra are, in order:

1. **Fastest bots** — warm engines, first token in well under a second of model latency, no cloud VM to boot.
2. **Smallest context bill** — zero cost while idle, lean prompt, tools loaded on demand, compaction that keeps details.
3. **Exact cost with hard caps** — every token and dollar per message, bot, room and routine; caps that actually stop.
4. **Any subscription, one app** — Claude, ChatGPT/Codex, Grok, Gemini, API keys, Ollama. Others lock you in.
5. **Safe by default on your own PC** — approval for risky steps, a kill switch that really stops, full audit.
6. **Light, stable Windows app** — one-click per-user installer, no Python/WSL, no account, no telemetry.
7. **Open** — source on GitHub, runs on your desktop free; paid cloud tier later (Phase 10).

---

## 2. Who we are up against

| Product | What it is | Runs where | Price | Engines |
|---|---|---|---|---|
| **dusk bot** (dusk.bot) | Electron desktop app: bots as chat contacts, rooms, routines, connectors, computer use. Closest twin to us | User PC (+ dusk cloud, phones) | Free personal; cloud $20–119/mo; noncommercial licence, paid work licence *(prices unverified)* | Official CLIs (Claude Code, Codex, Grok, Copilot…), API keys, Ollama |
| **OpenAI dots** | Always-on agent, one per user, own cloud computer, 4,000+ apps, Activity View | OpenAI cloud; set up from ChatGPT desktop | Pro / Business Premium / Enterprise only, some markets | OpenAI only |
| **ChatGPT desktop (ex-Codex app)** | Threads, worktrees, skills, automations, memory, browser, Windows computer use (foreground) | User PC + Codex Cloud | Free app; plans up to $500/mo; limits cut Oct 2026 | OpenAI only |
| **Grok Bot** (xAI/SpaceXAI + Cursor) | Roster of bots on one shared cloud computer, routines, Slack team bots | Cloud; Windows/macOS/iOS apps | In X/SuperGrok plans, $30–200/mo | Grok only |
| **Meta Muse** | Consumer agent on a cloud VM, Sentinel approval agent, WhatsApp, Mac app | Cloud; no Windows app | Free / $20 / $100, weekly "Muse tokens" | Meta only |
| **nanoMuse** (ex-OpenMuse) | Open-source Muse clone, screen control, 31 providers | User devices + relay | GPL-3.0 | Many |
| **OpenClaw** (ex-Clawdbot/Moltbot) | Open-source personal agent: 20+ chat channels, ClawHub skills, heartbeat + cron | User PC/server | MIT, free | Many |
| **Hermes Agent 1.0** (Nous) | Self-learning agent; desktop now has named bots, group chats with @mentions, Kanban, routines | User PC + Nous cloud | MIT; Portal $0/20/100/200 | Many; Codex CLI; Claude only via Max extra usage |
| **T3 Code** | Fast control plane for coding agents: worktrees, diffs, permission modes, terminal | User PC + phone | MIT, free | Official CLIs + ACP |

Also checked: nanobot, ZeroClaw, NanoClaw, PicoClaw, IronClaw, NullClaw, Manus, Grok Build.

---

## 3. Gap matrix (● strong · ◐ partial/weak · ○ missing)

| Capability | dusk | dots | ChatGPT desk | Grok Bot | Muse | OpenClaw | Hermes | T3 | **Majarra target** |
|---|---|---|---|---|---|---|---|---|---|
| Use your own Claude **and** ChatGPT plans | ● | ○ | ○ | ○ | ○ | ◐ | ◐ | ● | ● |
| Exact per-message cost ledger | ◐ | ○ | ○ | ○ | ○ | ◐ est. | ◐ est. | ◐ est. | ● exact |
| Hard spend caps per bot/room/routine | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ● |
| Zero token cost while idle | ◐ | ○ | ◐ | ○ | ○ | ○ heartbeat | ◐ | ● | ● |
| Lean prompt, tools on demand | ◐ | ? | ◐ | ○ 200K+/turn | ○ | ○ | ◐ 16–30 KB fixed | ● | ● |
| Compaction that keeps ids/paths/errors | ◐ new | ? | ○ loses rules | ○ | ○ | ○ | ● | ◐ | ● |
| Warm engine, fast first token | ◐ | ○ VM boot ~2 min | ◐ | ○ | ○ | ○ slow start | ◐ | ◐ 2-min unload | ● |
| Safe default (ask before risky) | ○ full access | ● | ◐ | ◐ | ● | ○ | ○ AI auto-approves | ○ full access | ● |
| Kill switch that really stops | ? | ? | ? | ? | ? | ○ ignored "stop" | ? | ◐ | ● < 1 s |
| Native Windows PC control | ◐ | ○ cloud | ◐ takes screen | ○ | ○ | ◐ | ◐ | ○ | ● UIA first |
| Bots, teams, rooms | ● | ○ one dot | ○ | ● | ○ | ◐ | ● | ○ | ● |
| Learning loop with approval + verify | ◐ hidden spend | ○ | ◐ | ○ | ○ | ○ | ● no verify | ○ | ● |
| Curated/signed skills | ◐ | — | ● | — | — | ○ 341 malicious | ◐ | — | ● |
| Coding: worktrees, diffs, PR | ◐ | ○ | ● | via Cursor | ○ | ○ | ◐ | ● | ● (Phase 7) |
| Messaging (WhatsApp/Telegram) | ● | ◐ Slack/Teams | ○ | ◐ Slack | ● WhatsApp | ● | ● | ○ | ● (Phase 8) |
| Local-only, no account, no telemetry | ○ | ○ | ○ | ○ | ○ | ● | ● | ● | ● |
| Light Windows install (no Python/WSL) | ◐ SmartScreen | — | ● | ◐ 1 GB RAM | ○ no app | ○ WSL | ○ Python+Node+FFmpeg | ◐ 88 Win issues | ● |
| Arabic UI | ○ | ○ | ○ | ○ | ○ | ○ | ◐ 1,837 untranslated | ○ | ● |
| Open source, commercial use OK | ○ noncommercial | ○ | ○ | ○ | ○ | ● | ● | ● | ● |

**The empty cells nobody fills:** exact cost + hard caps, zero idle cost, safe defaults with a real kill switch,
native Windows control on the user's own PC, all subscriptions in one app, and a light Windows install. That is
the product.

---

## 4. Speed and context: what we must build

### 4.1 Bugs in our code today (found in this study, verified)
- **Bots forget the conversation.** `orchestrator.ts` passes only the new message to the engine, and
  `claude-args.ts` runs `--no-session-persistence` with a new `claude` process per message. Every turn starts blank.
- **No live typing.** `--include-partial-messages` is not set and `stream-mapper.ts` drops `stream_event`, so text
  appears only when a whole assistant message ends. This is the biggest cause of a "slow" feel.

### 4.2 Ranked plan (full detail in [`research/competitors/speed.md`](research/competitors/speed.md))
| # | Change | Gain | Effort |
|---|---|---|---|
| 1 | Token streaming (`--include-partial-messages`, map `text_delta`) | First words on screen as soon as the model writes them | S |
| 2 | One warm Claude process per thread (stream-json stdin, `result` = end of turn, `interrupt` to cancel, idle close 10–15 min) | Removes ~300 ms+ spawn per message (Linux measure; Windows likely more), keeps cache warm, **fixes history** | M |
| 3 | Pre-warm when a thread opens or the user starts typing; one spare per bot config; never a dummy prompt | Hides spawn entirely | S–M |
| 4 | Speed telemetry per run: spawn, init, first token, first paint, result, cache-read ratio | Proves every claim; CI budgets | S |
| 5 | Batch stream deltas into 16–33 ms frames before DB write + IPC; render on `requestAnimationFrame` | Smooth UI under load | S |
| 6 | Byte-stable prompt prefix per thread; volatile context after the user text | High cache hit rate = cheaper + faster | S |
| 7 | Codex: one shared `codex app-server`; thread/turn/steer/interrupt/resume | Same warm-engine win for ChatGPT plans | M |
| 8 | Small model off the critical path (titles, summaries, memory, triage, room routing) | Big model only does the real work | M |
| 9 | Tools deferred by default; tool-output store returns head + tail + every error line + handle | Context stays small; errors never hidden | M |
| 10 | Compaction at natural breaks, keeping an index of exact ids/paths/errors (Hermes idea); per-member compaction in rooms | Long chats stay cheap and correct | M |
| 11 | Electron startup: paint cached thread list first, defer detection and fonts, single-file main bundle | App open < 1.5 s target | M |
| 12 | Virtualized threads, bounded history pages, tool output only when expanded (T3 rules), CI wire-size budget | Never slows down with long or many runs | M |

Measured here: `claude` spawn → `system/init` = **281–359 ms** on a Linux VM, no model call
([`bench/init.mjs`](research/competitors/bench/init.mjs)). Windows numbers come from #4.

---

## 5. Features to take (best of each, our own build)

| From | Take | Our twist |
|---|---|---|
| T3 Code | Warm processes, server-owned state, wire-size budgets, worktrees + diffs + PR, plan mode, queue/steer, keyboard-first | Safe default instead of full access; keep-warm that does not cold-start after 2 min |
| Hermes | Compaction with exact-id index, cache-ping-only-when-cheaper, pruned output on disk with a pointer, on-demand tools, `/learn`, skill audit + undo, cheap-model room router | Verify a skill by replay before keeping; approval by default; per-member compaction |
| OpenClaw | Messaging channels, cron, file-based memory | Event triggers instead of an LLM heartbeat (zero idle cost); signed skills only |
| dusk | Connector UX: one-click OAuth, background refresh, "reconnect" card; watch-and-take-over computer use; saved logins typed without the model seeing them | No account, no relay, no telemetry; approval default |
| dots / Muse | Activity View of everything a bot did; separate checker for outbound sends (Sentinel); read-only proactive suggestions | Runs on the user's PC; checker is our PolicyEngine, not a second LLM that can auto-approve |
| Grok Bot | Roster of bots with jobs; team bots in Slack | Exact meter and caps; any engine |
| ChatGPT desktop | Skills, automations with app triggers | Same, on any subscription |

---

## 6. Decisions (asked 2026-12-11; Ahmad chose the recommendation on 1–4)

1. **Default language:** (a) English default, Arabic one click away, or (b) follow the Windows display language,
   both equal. Recommendation: **(b)**, zero extra cost.
2. **Open-source licence** for the GitHub release: MIT/Apache-2.0 (max adoption, others can resell) or
   AGPL/source-available (protects the cloud tier). Recommendation: **Apache-2.0 for the desktop app**, cloud
   service code kept private.
3. **Order of work:** Recommendation: a new **Phase 1.5 "Speed core"** (items 1–7 above plus the history fix)
   right after Phase 1, before bots/rooms, so every later feature is built on warm, streaming, measured engines.
4. **Grok and other CLIs:** add Grok Build (ACP) and Gemini CLI/agy as engines when their terms allow,
   through one ACP adapter (T3's approach). Recommendation: yes, Phase 3.
5. **Product name and landing page:** keep "Majarra" for the open product and a later landing site (not now).

After these answers: PLAN.md, ROADMAP.md and TASKS.md are rewritten to this order, with every task owner, test and
acceptance check, through v1 ship, open-source release, and the cloud tier.
