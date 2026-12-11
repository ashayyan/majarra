# Competitor report: "Grok Bot" (xAI / SpaceXAI + Cursor)
Research date: 2026-12-11. Method: web search snippets only. WebFetch could not reach x.ai, docs.x.ai, flaviocopes.com or windowsmode.com (DNS blocked in this sandbox), so official pages were seen only as search snippets. Items marked **(unverified)** come from one third-party source or from sources that disagree.

## 0. Identification (answer: high confidence)
"Grok Bot" (also written "Grokbot") is a **real, official product**: xAI's (now branded **SpaceXAI** after the June 2026 SpaceX/xAI/Cursor combination) **always-on agent app**, built jointly with **Cursor**. It launched in **early beta on 2026-08-11**, one day before Grok 4.6. It is xAI's answer to OpenAI **dots** (DevDay, Sep 30 2026) and Meta **Muse**. Comparison pieces group these three together, sometimes with Claude Duet/Claude Tag, Gemini Spark, Hermes Agent, OpenClaw and Poke.
- Official announcement: https://x.ai/news/introducing-grok-bot
- Official docs: https://docs.x.ai/grok-bot/... and https://docs.grok.com/grok-bot/... (also mirrored at prod.cursor.com/docs/grok-bot)
- Hypebeast: https://hypebeast.com/2026/8/spacexai-grok-bot-brings-autonomous-ai-teammates-to-desktop
- Interesting Engineering: https://interestingengineering.com/ai-robotics/xai-grok-bot-computer-agent

Related xAI products that the owner might also mean:
- **Grok Automations / Tasks** (scheduled prompts and email triggers in the Grok chat app; Automations shipped 2026-07-16). https://x.ai/news/grok-automations
- **Grok Connectors** (Gmail, GCal, Drive, Outlook, Teams, OneDrive, SharePoint, Salesforce, plus custom MCP). https://x.ai/news/grok-connectors
- **Grok Build**: terminal coding agent, a rival to Claude Code and Codex. Beta May 2026, Windows PowerShell installer 2026-05-25, reportedly 1.0 on 2026-08-07 **(unverified)**. https://x.ai/news/grok-build-cli
- **Grok companions**, Grok in X, Grok in Tesla. These are not the "bot".

## 1. What it is, platforms, pricing, markets
**Concept.** You create a roster of "Bots" (AI teammates). Each Bot has a job, its own memory, and access to a **persistent cloud computer** (browser, file system, terminal) hosted in Cursor's cloud. It signs into your apps and keeps working while your device is off. (buildfastwithai, ayautomate, kie.ai, taskade, paralect)

**Platforms.** Desktop app for **macOS and Windows (x64 and Arm64)**, plus iOS. Android was "coming soon" and later reported as available **(unverified; sources conflict)**. There is no Linux desktop app **(sources conflict)**. Sources: https://www.windowsmode.com/grok-bot-for-windows/ , https://www.layer3labs.io/guides/what-is-grok-bot
- A Windows forum post reports the desktop client using more than 1 GB of RAM: https://forum.cursor.com/t/grok-bot-eating-over-1gb-of-ram-on-window/171561

**Pricing and plans.**
- At launch: SuperGrok Heavy, Cursor Ultra and Cursor Teams Premium only.
- 2026-08-26: widened to SuperGrok, SuperGrok Plus, SuperGrok Heavy, Cursor Pro/Pro+/Ultra and Cursor Teams.
- Mid-Oct 2026: **"The X Subscription"** bundles Grok, Grok Bot, Cursor and X Premium. Tiers are Free, Premium **$30/mo**, Super **$100/mo** ("15x more AI usage") and Ultra **$200/mo**, plus Teams/Enterprise. The top-tier price is disputed ($100 vs $200). Legacy SuperGrok, Cursor and X Premium plans continue. Sources: https://propakistani.pk/2026/10/13/x-launches-unified-ai-subscription-with-grok-cursor-and-x-premium/ , https://www.theblaze.com/tech/the-x-subscription-launch , https://www.ayautomate.com/blog/grok-bot-xai-ai-agents-explained
- Usage is a **weekly Grok Bot pool**. When a Bot delegates work to Cursor agents, that work draws on **separate Cursor allowances**. There is no Bot-specific spend cap **(unverified)**.

**MENA / Saudi.**
- xAI and HUMAIN signed a framework agreement in Nov 2025 to deploy Grok nationwide in KSA: https://x.ai/news/grok-goes-global-with-ksa
- Tesla in-car Grok reached the UAE and KSA (also Qatar, Jordan, Israel) via software 2026.32.6 from 2026-09-17: https://www.notateslaapp.com/news/4712/
- Grok-powered X post auto-translation works in the UAE: https://tbreak.com/x-auto-translation-ios-editing-uae
- **No source confirms Grok Bot's availability or pricing in Saudi Arabia or the UAE, or Arabic UI/RTL support (unverified, likely English-first UI).**
- Indonesia and Malaysia blocked Grok during the Jan 2026 deepfake scandal.

## 2. Features
| Area | Status | Notes / source |
|---|---|---|
| Always-on / background | Yes | Cloud computer per account, runs while you are offline. All Bots on an account share one cloud computer (16 GB RAM per forum). https://forum.cursor.com/t/grok-bot-shared-computer-at-12-of-16-gb-ram-right-after-restart-platform-processes-overnight-crash-and-connectors-logged-out/174574 |
| Multi-agent | Yes | Roster of Bots. Bots hand coding to Cursor cloud agents or Grok Build. Comparison pieces call "teamwork between multiple agents" its differentiator. |
| Team bots | Yes | "Team Bots", renamed "Shared Bots" late Oct 2026 **(unverified)**. Live in Slack (mention or DM). Owner/Manager permissions. No Slack guests or Slack Connect. https://docs.grok.com/grok-bot/team-bots , https://docs.x.ai/grok-bot/shared-bots |
| Connectors | Yes | Cursor marketplace plugins/MCP: Gmail, Notion, GitHub, Slack, X and more. Available to every Bot on the account. **Local MCP servers are not supported** because Bots run in the cloud. https://www.grokbotwiki.com/guides/grok-bot-plugins-mcp , https://www.usecarly.com/blog/grok-bot-connectors/ |
| Memory | Yes, per Bot | Each Bot keeps its own memory, and duplicating a Bot does not copy it. Shared memory needs a plugin (e.g. Hindsight). Reportedly memory cannot be viewed or edited **(unverified)**. https://aiagentmemory.org/articles/grok-bot-memory/ |
| Scheduling | Yes | "Routines" can be managed from Slack since v0.61.0 **(unverified)**. The Grok chat app separately has Automations (schedule and email triggers). |
| Browser / computer use | Cloud: yes. Local PC: partial | Local execution needs a per-desktop policy: Ask every time / Always allow / Never. https://docs.x.ai/grok-bot/approvals-security-and-privacy . **Local GUI computer use (screen/click) is not generally shipped**: TestingCatalog says it is in development; forum users say it worked briefly in late Oct and was then disabled; several bugs block local shell/read. https://forum.cursor.com/t/local-computer-use-for-grok-bots/174043 , https://forum.cursor.com/t/bots-refusing-local-commands-after-update-0-79-2/177526 , https://forum.cursor.com/t/grok-bot-0-71-2-local-read-shell-blocked-as-never-despite-synced-ask-always/175089 |
| Approvals UX | Exists, criticised | Forum thread "Authorization death by 1000 clicks": https://forum.cursor.com/t/authorization-death-by-1000-clicks/170087 |
| Voice | Dictation "in any app" planned **(unverified)** | https://www.testingcatalog.com/grok-bot-to-get-local-computer-use-and-dictation-in-any-app |
| X integration | Via connector, plus X search in models | Grok 4.7 tools include web search and X search. |
| Coding | Strong | Delegates to Cursor and Grok Build. Grok 4.7 targets coding and agents. |
| Model choice | Grok-only (Grok 4.6/4.7, 4.7 Fast in Cursor) | Users ask for cheaper model options **(no BYO model / BYO subscription found)**. |

## 3. Speed and context efficiency
- **Grok 4.6** (2026-08-12) and **Grok 4.7** (2026-09-21): **500K context**, $2/M input, $6/M output, $0.50/M cached input. Prompts of 200K tokens or more bill at double rates. Output speed about **58 tok/s** (DeepLearning.AI, for 4.6). A "Fast" variant gives about 2x speed at 2x price, possibly only in Cursor and Grok Build. Sources: https://docs.x.ai/developers/models/grok-4.6 , https://openrouter.ai/x-ai/grok-4.6 , https://www.deeplearning.ai/the-batch/groks-cursor-alliance-pays-off , https://www.eesel.ai/blog/grok-4-6-pricing , https://x.ai/blog/grok-4-7 , https://letsdatascience.com/news/xai-releases-grok-47-with-500k-context-43aa2021
- **Context inefficiency is the main complaint.**
  - Every Bot call re-sends the Bot's instructions, memory, tool list and recent chat.
  - One user reported **200-250K input tokens per reply** on a long-lived Bot, which crosses the 2x price threshold.
  - Users ask for manual prune/compaction without having to create a new Bot.
  - There is a "cache bug burning quota" thread.
  - Sources: https://forum.cursor.com/t/grok-bot-token-usage/174723 , https://forum.cursor.com/t/grok-bot-prune-compact-an-agent-s-context-without-creating-a-new-bot/168333 , https://forum.cursor.com/t/grok-bot-cache-bug-burning-quota/173201
- **Quota burn.**
  - "Ultra weekly allowance reached 99% in three days": https://forum.cursor.com/t/grok-bot-ultra-users-how-do-you-make-the-weekly-allowance-last-mine-reached-99-in-three-days/171221
  - "~$1,500 in one week running a Grok Bot fleet": https://forum.cursor.com/t/1-500-in-one-week-running-a-grok-bot-fleet-expected-or-a-bug/172705
  - "Grok Bot draining Cursor credit pool": https://forum.cursor.com/t/grok-bot-draining-cursor-credit-pool/169982
  - Meters flip between 77% and 100% with no matching activity: https://betanews.com/article/grok-bot-usage-limits/
- **Latency.**
  - Slow-turn incidents (since resolved): https://forum.cursor.com/t/agent-taking-too-long-and-using-a-lot-of-usage/171901
  - Grok 4.6 takes minutes on simple tasks in Cursor: https://forum.cursor.com/t/cursor-grok-4-6-model-response-taking-too-long/170579/19
- **Reliability.** The shared cloud computer sits at 12 of 16 GB RAM after restart, crashes overnight, and logs connectors out (forum, link above).

## 4. Weaknesses / gaps
1. **Opaque cost.** Weekly percentage pools, two overlapping meters (Bot plus Cursor), no per-Bot spend cap, unannounced allowance cuts, billing and refund complaints. https://www.trustpilot.com/review/grok.com , https://www.gosearch.ai/blog/grok-bot-pricing-and-alternatives/ , https://myclaw.ai/blog/grok-bot-reviews
2. **Context bloat.** Full context is re-sent each turn, there is no user-controlled compaction, and long-lived Bots get expensive and slow.
3. **Locked to xAI and Cursor.** Grok models only. You cannot bring your own Claude or ChatGPT subscription, use Ollama, or run offline.
4. **Cloud-first, weak local Windows control.** Local GUI computer use is not shipped. Local shell is buggy and has "1000 clicks" approval fatigue. Local MCP servers are not supported.
5. **Privacy and data sovereignty.** Everything runs on a cloud VM holding your app logins.
   - Regulators: Irish DPC investigation (Feb 2026), Canadian OPC finding (June 2026, **unverified**), EU DSA probe (Jan 2026), UK Ofcom and ICO probes.
   - X shares chats for training by default.
   - Deletion story described as incomplete.
   - Sources: https://www.pbs.org/newshour/world/eu-investigates-musks-ai-chatbot-grok-over-sexual-deepfakes , https://www.aljazeera.com/news/2026/1/26/eu-launches-probe-into-grok-ai-feature-creating-deepfakes-of-women-minors , https://www.techradar.com/ai-platforms-assistants/elon-musk-and-grok-face-deeply-troubling-questions-from-uk-regulators-over-data-use-and-consent
6. **Safety and brand controversies.** The Jan 2026 sexual deepfake scandal (CCDH estimated about 3M images), country blocks (Indonesia, Malaysia), and the "unfiltered" design. This is a trust problem for enterprises and in conservative MENA markets.
7. **Arabic / RTL.** No evidence of Arabic-first UI, RTL layout, or Arabic benchmarks for Grok. The product appears English-first **(unverified)**.
8. **Beta maturity.** Early-beta label, frequent breaking updates (0.71, 0.79 regressions), RAM use on Windows, connectors logging out.
9. **Memory.** Per-Bot memory is not shared by default and reportedly cannot be viewed or edited **(unverified)**.
10. **Messaging channels.** Only Slack and Teams for team bots. No WhatsApp or Telegram found, and Slack guests and Slack Connect are excluded.
11. **Support** is largely automated (review sites).

## 5. Implications for Majarra (exploitable gaps)
- **Exact token and cost ledger** per bot, room and routine, with hard caps. This answers Grok Bot's top complaint directly.
- **Context efficiency as a headline feature**: user-visible context meter, automatic and manual compaction, lean per-turn prompts, prompt caching, smart routing to cheaper or local models (Ollama).
- **Bring your own subscriptions** (Claude Code, Codex), API keys and local models. No lock-in, and users can pick the fastest model for each task.
- **Local-first Windows control** with real approval-gated PC control that works today. Use batched or policy-based approvals to avoid "1000 clicks".
- **Arabic-first, RTL-native UX** and Arabic prompts and skills, aimed at KSA, UAE and Egypt. Also include Gulf data residency, privacy messaging and a "no data leaves your PC" mode.
- **Local MCP and local files** support, which Grok Bot lacks.
- **Inspectable, editable, shared memory** across bots and rooms.
- **WhatsApp and Telegram gateways** (dominant in MENA) ahead of Slack.
- **Stability and a lightweight client** on Windows, competing on RAM and cold-start speed.
- **Brand trust**: a neutral, safety-conscious, family-appropriate brand versus Grok's controversies.

## Other sources consulted
- https://www.buildfastwithai.com/blogs/grok-bot-review
- https://nextaicompare.com/articles/grok-bot-xai-always-on-agents/
- https://aitoolsreview.co.uk/insights/grok-bot-agent-launch
- https://www.helio.im/blog/grok-bot-vs-claude-tag/
- https://emergent.sh/learn/dots-vs-muse-vs-grok-bot
- https://every.to/personal-agents-comparison
- https://www.aljazeera.com/economy/2026/9/30/openai-launches-dots-personal-ai-assistant-built-to-handle-everything
- https://www.mindstudio.ai/blog/chatgpt-dots-vs-muse-grok
- https://www.kucoin.com/news/flash/xai-launches-grok-cli-installer-for-windows-powershell-enters-ai-coding-agent-market
- https://pasqualepillitteri.it/en/news/10006/grok-build-1-0-xai-leaves-beta
- https://www.lindy.ai/blog/grok-build.md
- https://www.mindstudio.ai/blog/grok-automations-scheduled-tasks-email-triggers
