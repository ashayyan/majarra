# OpenAI competitive study: "dot" (dots), ChatGPT desktop app / Codex, Work, Atlas
Date: 2026-12-11. Analyst notes for Majarra (Arabic-first Windows desktop agent app).

Method note: WebFetch was blocked by the session network (techcrunch.com, fortune.com, thenextweb.com failed DNS),
so everything below comes from web-search result snippets of the listed sources, not full-page reads.
Items marked (unverified) appear in a single secondary source or sources conflict.

---------------------------------------------------------------------
## 0. What is "dot from OpenAI"?

**Answer: OpenAI "dots" (stylized lowercase), launched at DevDay, 29 Sep 2026. Confidence: ~90%.**

- Official: "Introducing dots" https://openai.com/index/introducing-dots/ , product page https://chatgpt.com/features/dots/ , https://openai.com/dots/
- Coverage: Axios https://axios.com/2026/09/29/openai-dots-ai-assistant-devday ; Al Jazeera https://www.aljazeera.com/economy/2026/9/30/openai-launches-dots-personal-ai-assistant-built-to-handle-everything ;
  Fortune https://fortune.com/2026/09/29/openai-takes-on-metas-muse-with-new-dot-agents-and-unveils-a-potential-google-workspace-competitor/ ;
  TechCrunch https://techcrunch.com/2026/10/26/how-openai-turned-its-coding-tools-into-dots-an-always-on-personal-assistant/ ;
  Semafor https://www.semafor.com/article/09/29/2026/openai-unveils-its-muse-competitor-dots ; PCWorld https://pcworld.com/article/3246780/openais-dots-are-always-on-ai-agents-for-work.html
- Positioned against Meta's "Muse" assistant. TechCrunch frames dots as OpenAI's *coding tools (Codex) turned into an always-on personal assistant* - i.e. dots = Codex harness + cloud computer + proactivity.

Alternatives (lower probability):
| Candidate | Probability | Why |
|---|---|---|
| dots (always-on agent) | ~90% | Literal name match, flagship DevDay 2026 launch, agentic |
| ChatGPT desktop app (unified, Codex built in, July 2026) | ~6% | The agent desktop app most comparable to Majarra; dots are set up from it |
| OpenAI hardware device | ~2% | Not named "io" anymore; shipping not before end Feb 2027 (9to5mac https://9to5mac.com/2026/02/10/jony-ives-ai-hardware-is-delayed-to-2027-and-wont-be-called-io/ ; MacRumors https://www.macrumors.com/2026/02/20/jony-ive-openai-smart-speaker-2027/ - likely smart speaker w/ camera). Final name unknown. |
| Atlas / Pulse / Operator | ~2% | Atlas reportedly deprecated/folded into the desktop superapp; Operator long ago folded into ChatGPT agent |

Recommendation: treat "dots" as the target, but study the **unified ChatGPT desktop app (Codex + Work + Chat)** as the real head-to-head competitor on the Windows desktop, since dots run in OpenAI's cloud, not on the user's PC.

---------------------------------------------------------------------
## 1. Product landscape as of Dec 2026

### 1a. dots
- Always-on agents, each with its **own cloud computer** (OpenAI VM), working "24/7" toward user goals; learn from feedback over time.
- Models: GPT-6 Astra at launch; OpenAI page notes a 3 Nov 2026 update adding **GPT-6.1 Terra** (unverified details). Reports conflict about GPT-6.1 Astra being cancelled.
  (https://openai.com/index/introducing-dots/ , https://rits.shanghai.nyu.edu/ai/openai-dots-always-on-agents/)
- **4,000+ apps via OpenAI plugins** (https://www.digitaltrends.com/computing/openais-dots-push-ai-beyond-chatbots-with-always-on-agents-that-can-investigate-build-and-act-across-4000-apps/)
- **Memory**: starts with context from ChatGPT memory; keeps "notes to itself" (OpenAI says it does not train directly on these).
- **Proactive research**: when idle, scans connected apps with **read-only** tools for ways to help; cannot send messages/modify/control browser or PC during proactive mode.
- **Activity View**: observe all work incl. background, redirect the dot.
- **Surfaces**: set up in ChatGPT desktop app or desktop browser; then reachable on mobile; Slack and Microsoft Teams messaging; SMS "coming soon".
- **Multi-agent**: "teams of dots" is a stated *future* vision; launch is **one dot per user**.
- **Availability**: Pro, Business Premium, Enterprise in eligible markets (sources disagree: Axios says Pro/Business/Enterprise). Some Business workspaces saw "not available yet". Not available to under-18s.
  Privacy FAQ: https://help.openai.com/ar/articles/20001529-dots-privacy-security-and-safety-faqs (Arabic URL serves English text - no Arabic localization of the FAQ).
- **Pricing**: included on Pro (from $100/mo entry per one review), dot chats reportedly don't consume plan limits (unverified); extra dots "paid later" at unannounced price.

### 1b. ChatGPT plans after DevDay 2026
- Free $0, Go $8, Plus $20, Pro from $100 ("Pro 200" at $200), new **Pro 500 at $500/mo** (25x Plus allowance, exclusive Ultrafast at launch).
- **Pro 200 Work+Codex usage halved from 30 Oct 2026 (20x -> 10x Plus)** - widely criticized.
  (https://thenewstack.io/openai-halves-200-plan/ , https://www.businesstoday.in/technology/news/story/chatgpt-now-has-a-500-monthly-plan-with-8x-faster-computing-what-happens-to-the-200-pro-tier-558697-2026-09-30 , https://codersera.com/blog/chatgpt-pro-500-plan-explained-2026/ , https://www.reworked.co/ai-news/the-biggest-announcements-from-openai-devday-dots-agents-new-500-plan/)
- Business Premium seats (announced Aug 2026, waitlist) include a dot (unverified).

### 1c. Codex app -> unified ChatGPT desktop app
- Codex app: macOS (Feb 2026), **Windows 4 Mar 2026** via Microsoft Store; native sandbox, PowerShell, WinUI skill; same skills/automations/worktrees as Mac.
  (https://community.openai.com/t/the-codex-app-is-now-on-windows/1375704 , https://www.engadget.com/ai/openai-brings-its-codex-coding-app-to-windows-195345429.html , https://thenewstack.io/openais-codex-is-now-on-windows/)
  Known bug: app failed to start for **non-ASCII Windows usernames** (GitHub openai/codex #13553) - relevant to Arabic usernames.
- Apr 16 2026 "Codex for (almost) everything": computer use (background on macOS), in-app browser with page annotations, image gen, memory, plugins (90+), proactive "where to pick up" suggestions.
  (https://openai.com/index/codex-for-almost-everything/ , https://9to5mac.com/2026/04/16/openais-codex-app-adds-three-key-features-for-expanding-beyond-agentic-coding/)
- **Windows Computer Use: Codex app 26.527, 29 May 2026** - sees/clicks/types in the **foreground** (macOS version runs in background). (https://aicatchup.com/news/codex-windows-computer-use-and-chatgpt-mobile) (secondary)
- **9 Jul 2026: Codex merged into a unified ChatGPT desktop app (Mac + Windows), free for all users**; old app renamed "ChatGPT Classic"; **ChatGPT Work** launched (GPT-5.6, multi-step agent producing docs/sheets/decks/sites, standing automations e.g. scheduled Slack summaries, Gmail/Slack triggers on Plus). Atlas folded in as built-in browser; standalone Atlas discontinued.
  (https://www.neowin.net/news/openai-launches-chatgpt-work-and-unveils-unified-desktop-app-with-codex-built-in/ , https://en.wikipedia.org/wiki/OpenAI_Codex_(AI_agent) , https://multiplecodex.com/codex-app-is-now-chatgpt-app/ , https://codex.danielvaughan.com/2026/07/17/codex-chatgpt-unified-desktop-app-cli-migration-codex-app-detection-workarounds/ , https://aiwiz.uk/blog/chatgpt-work/)
- Codex Cloud: tasks can run browser + desktop on an OpenAI VM, continue after laptop closes, private preview link, SSH; reusable cloud environments across devices (29 Sep 2026).
  (https://datanorth.ai/news/codex-cloud-browser-desktop-use , https://techcrunch.com/2026/09/29/openai-gives-codex-reusable-cloud-environments-that-work-across-devices/)
- Dec 2026 changelog: chat forking into Git worktrees, broader worktree diffs, branch/thread search. (https://learn.chatgpt.com/docs/changelog , https://releasebot.io/updates/openai/codex)
- Local models: Codex CLI `--oss` with Ollama / LM Studio (gpt-oss default). Codex *app* Ollama integration only via `ollama launch` (unverified); tool-calling via Ollama /v1/responses reported flaky.
  (https://docs.ollama.com/integrations/codex , https://ollama.com/blog/codex , https://huggingface.co/Sheikylife/codex-ollama-protocol-bridge)

### 1d. Atlas
- Launched Oct 2025 macOS-only; Windows "coming soon" never clearly shipped; OpenAI launch page now notes deprecation; folded into unified desktop app (https://openai.com/index/introducing-chatgpt-atlas/). Not a separate competitor anymore.

---------------------------------------------------------------------
## 2. Feature matrix (OpenAI stack vs relevance to Majarra)

| Feature | OpenAI (desktop app / Codex / Work / dots) | Notes |
|---|---|---|
| Threads | Yes; forking; thread search | |
| Worktrees | Yes (Codex), forks into worktrees | Coding-centric |
| Automations / schedules | Codex automations; Work standing automations + Gmail/Slack triggers; dots run 24/7 | Cloud-side |
| Skills | Yes (incl. WinUI skill) | |
| Computer use | macOS background; **Windows foreground only** (takes over your screen); dots/Codex Cloud on OpenAI VM, not your PC | |
| Connectors | 90+ Codex plugins; dots claim 4,000+ apps | Big moat |
| Memory | ChatGPT memory + dot self-notes; delayed for EU/UK/Enterprise | |
| Multi-agent | One dot per user; "teams of dots" future; no confirmed user-facing multi-agent rooms | Gap |
| Speed tiers | Fast (~1.5x), Ultrafast (4.5x-8x; Pro 500 / some Pro 200), billed at 8x limits / 6x credits | Speed sold as paid lever |
| Providers | OpenAI models only (+ CLI oss mode) | Lock-in |
| Arabic/RTL | No native RTL layout; community requests open | Gap |

Speed docs: https://learn.chatgpt.com/codex/speed , https://developers.openai.com/blog/how-i-stay-in-the-flow-with-ultrafast

---------------------------------------------------------------------
## 3. Speed & context efficiency
- **Context window cut**: GPT-5.6 default input window in Codex 372K -> 272K (effective ~258K), more frequent auto-compaction.
  (https://www.infoworld.com/article/4198811/openais-codex-context-reduction-for-gpt-5-6-sparks-dissatisfaction-among-developers.html , https://community.openai.com/t/why-does-codex-report-a-258-400-token-context-window-for-gpt-5-6-sol/1394346 , https://codex.danielvaughan.com/2026/07/26/codex-cli-gpt56-sol-context-window-cap-272k-latency-regression-infrastructure-limits/)
- **Compaction slow + lossy**: status-page incidents for slow compaction (https://status.openai.com/incidents/01KSN9ATSF1WCJ5ZTQSR1H9CC7); compaction loses project rules/task state and misattributes approval errors (https://community.openai.com/t/context-compression-caused-codex-to-attribute-the-previous-approval-error-to-the-task-that-needs-approval-this-time/1388438 , https://community.openai.com/t/substantial-decrease-in-token-context-limit-causing-decrease-in-code-quality/1388563); reports of compaction "every request" burning credits. Users manually compact at 60-70%.
- **UI lag**: app freezes for minutes / lags with many files (https://community.openai.com/t/codex-ui-extremly-slow-freezing-for-minutes-at-a-time/1381784 , https://community.openai.com/t/codex-becomes-extremely-slow-and-causes-severe-ui-lag-when-working-with-many-files/1376629).
- **dots slow**: ~5 min for one dinner booking; ~2 min cloud computer spin-up for a simple research task; "slow, expensive, repackaged Codex" (Japanese reactions). Speed scaling per dot promised "in the future" (i.e. paid).
  (https://www.eesel.ai/blog/openai-dots-review , https://sekahan0623.com/en/global-reactions-en/openai-dots-always-on-agent-what-is-new-japanese-reactions/ , https://aiprofitboardroom.com/blog/openai-dots/)
- Caching: no public user-facing prompt-cache controls/visibility in the app found (unverified - absence of evidence).

---------------------------------------------------------------------
## 4. Weaknesses / gaps
1. **Arabic/RTL**: no automatic RTL detection / bidi layout in ChatGPT or Codex desktop; Ctrl+Shift direction switch broken in Codex app; dots privacy FAQ not translated to Arabic; non-ASCII Windows username crash bug.
   (https://community.openai.com/t/request-for-native-rtl-support-for-arabic/1377816 , https://community.openai.com/t/ctrl-shift-switching-sides-in-chat/1384055)
2. **Locked to OpenAI**: no Claude/Gemini; local models only via CLI oss mode.
3. **Cost opacity**: limits expressed as "5x/20x Plus" with no absolute baseline; silent limit cuts; credits draining while idle; one user's metering ~$28/day above token math; Pro 200 halved.
   (https://community.openai.com/t/codex-rate-limits-discussion-thread/1378553 , https://community.openai.com/t/codex-pro-5x-weekly-limit-exhausted-in-2-days-with-unchanged-workflow-purchased-credits-not-applied/1390726 , https://community.openai.com/t/openai-please-explain-publicly-is-pro-200-codex-usage-being-reduced-before-october-30/1405405 , https://developers.openai.com/codex/pricing.md)
4. **Windows PC control is foreground-only** (hijacks the screen); dots act on a *cloud* VM, not the user's PC/files/apps.
5. **Privacy**: dots hold connected-account access 24/7 in OpenAI cloud; proactive scanning of your apps; retention of cloud sessions/credentials not clearly documented (unverified).
6. **Speed as an upsell**: Ultrafast costs 8x limits; $500 plan; dots slow cold start.
7. **Multi-agent immature**: one dot per user; teams of dots not shipped.
8. **Availability**: dots Pro/Business Premium/Enterprise only, "eligible markets", rollout spotty; personalization delayed in EU/UK.
9. **Product churn**: Codex app -> ChatGPT app merge, Atlas deprecated, ChatGPT Classic, plan reshuffles - user confusion and CLI app-detection breakage.
10. **Reliability**: compaction incidents, UI freezes, dots features breaking ("call didn't work").

---------------------------------------------------------------------
## 5. Implications for Majarra (exploitable gaps)
1. Native Arabic-first RTL/bidi UI (and test with Arabic Windows usernames/paths).
2. Multi-provider in one app: Claude Code + Codex + API keys + Ollama, per-bot model choice; route around OpenAI limit cuts.
3. Exact token/cost ledger per message/bot/room vs OpenAI's "Nx Plus" opacity; show remaining subscription quota and cache hits.
4. Real multi-agent bots/teams/rooms today vs "one dot per user".
5. Local Windows PC control that is approval-gated and can run without stealing focus (UIA/background where possible) vs foreground-only Codex CU.
6. Local-first privacy: data on the user's PC, no 24/7 cloud VM holding credentials; Ollama fully offline.
7. Speed without upsell: instant local start (no ~2-min VM spin-up), streaming, cheap-model routing for trivial steps.
8. Context efficiency: transparent, user-controllable compaction that preserves pinned rules/task state; show context meter; prompt-cache-friendly prompt layout; never silent auto-compact loops.
9. Routines on the user's own subscription (no $500 tier) with local scheduling and approval gates; proactive suggestions read-only like dots but local.
10. Stability/clarity: one stable app, no plan churn; works in MENA markets where dots availability is unclear.
