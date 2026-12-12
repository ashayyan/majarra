# Open-source building blocks for Majarra (review, December 2026)

This review looks for free, open-source projects that could replace or speed up parts of Majarra. Majarra is Apache-2.0, so a dependency must be permissive (MIT, Apache-2.0, BSD, ISC). GPL and AGPL projects are marked REFERENCE only. MPL-2.0 is borderline.

How to read the tables:

- **Activity** gives the star count and the month of the page copy I read (for example "Nov 2026 copy"). Most GitHub pages I could read did not show a release date, so I say so instead of guessing.
- **Verdicts**: ADOPT (use as a dependency), ADAPT (borrow the design or a piece), REFERENCE (licence or stack does not fit, learn from it), KEEP OURS (ours is as good or the project does not fit).
- Anything I only saw in a search result title, not on the page itself, is marked (unverified).
- GitHub's API was not reachable from this session, so star counts come from the GitHub web pages as read through a fetch service, which served stored copies dated September to December 2026.

---

## 1. Engine adapters for agent CLIs

| Project | Licence | Stack | Activity | Verdict and why |
|---|---|---|---|---|
| Agent Client Protocol TypeScript SDK (`@agentclientprotocol/sdk`) https://github.com/agentclientprotocol/typescript-sdk | Apache-2.0 | TypeScript | 256 stars, 694 commits (Sep 2026 copy) | **ADOPT**: one typed client for every ACP agent (the ACP agents page lists Claude via adapter, Codex via adapter, GitHub Copilot, Gemini CLI, Cursor, OpenCode, Goose, Hermes Agent, OpenClaw and many more), so new engines become config instead of code. |
| claude-agent-acp (was zed-industries/claude-code-acp) https://github.com/agentclientprotocol/claude-agent-acp | Apache-2.0 (adapter) | TypeScript, Node | 2.7k stars (Oct 2026 copy), publishes a `preview` npm tag on every push to main | **ADAPT**: good reference for mapping Claude to ACP, but it wraps the Claude Agent SDK, whose own terms are Anthropic's Commercial Terms of Service, not an open-source licence, so check that before shipping it inside Majarra. |
| codex-acp https://github.com/zed-industries/codex-acp (moved to agentclientprotocol/codex-acp) | Apache-2.0 | Rust (per Cargo files) | 871 stars on the archived Zed repo (Dec 2026 copy) | **SKIP** (Dec 12 check): its npm package depends on `@openai/codex`, so it installs the Codex CLI itself, and it drops the app-server's token usage, plan limits and steering. Codex stays on its native app-server. |
| GitHub Copilot SDK https://github.com/github/copilot-sdk | MIT | Node/TS, Python, Go, .NET, Rust, Java | 10.6k stars (Oct 2026 copy), page says generally available and moving to a Microsoft org | **SKIP** (Dec 12 check): version 1.0.34 ships its own Copilot runtime in a platform package and loads a native FFI module (koffi). Copilot already runs through the ACP SDK with the CLI the person installed, and ACP permission requests already go through Majarra's approval engine. |
| Claude Agent SDK TypeScript https://github.com/anthropics/claude-agent-sdk-typescript | Anthropic Commercial Terms (not OSS) | TypeScript | 1.9k stars (Dec 2026 copy) | **REFERENCE**: useful API, but it is not open source, so call the installed Claude Code CLI (or go through ACP) rather than bundling it. |

Notes:
- The ACP Registry went live on 28 Jan 2026. Zed and JetBrains IDEs install agents from it and it lists Claude Code, Codex CLI, GitHub Copilot CLI, OpenCode and Gemini CLI. Majarra could read the same registry to offer "add an engine" in one click.
- The OpenAI Codex repo is Apache-2.0 (133.8k stars, Nov 2026 copy). I could not read its `sdk/typescript` folder (robots blocked), so I cannot confirm the Codex TypeScript SDK details.

Sources read: https://github.com/agentclientprotocol/typescript-sdk , https://agentclientprotocol.com/libraries/typescript.md , https://agentclientprotocol.com/get-started/agents.md , https://zed.dev/blog/acp-registry , https://github.com/zed-industries/claude-code-acp , https://github.com/zed-industries/codex-acp , https://github.com/github/copilot-sdk , https://github.com/anthropics/claude-agent-sdk-typescript , https://github.com/openai/codex

## 2. Permission and approval policy, sandboxing of agent commands

| Project | Licence | Stack | Activity | Verdict and why |
|---|---|---|---|---|
| Anthropic Sandbox Runtime (`@anthropic-ai/sandbox-runtime`, `srt`) https://github.com/anthropics/sandbox-runtime (reached from anthropic-experimental/sandbox-runtime) | Apache-2.0 | TypeScript with Rust and C parts | 6.7k stars (Oct 2026 copy) | **ADOPT** (Linux and Mac now, Windows later): OS-level file and network fences without containers (Seatbelt on macOS, bubblewrap on Linux, Windows is alpha and needs a one-time elevated install), which adds a real wall under Majarra's ask-first rules. |
| AI SDK `@ai-sdk/policy-opa` https://ai-sdk.dev/docs/agents/policy-tool-approvals | Apache-2.0 (unverified, AI SDK repo licence not read) | TypeScript + OPA Rego (WASM or server) | docs page read Dec 2026 | **ADAPT**: copy its decision shape (`allow`, `deny`, `requires-approval`, `not-applicable`, with a reason, fail closed, shadow mode before enforcing) rather than pulling in OPA. |
| Cedar https://github.com/cedar-policy/cedar | Apache-2.0 | Rust, with a `cedar-wasm` crate for JS | 1.8k stars (Oct 2026 copy) | **REFERENCE**: a strong policy language, but a WASM engine is heavier than Majarra's zod rules need today. |
| Dogwood Local Engine (AWS) | not stated in the article | Rust library | announced Oct 2026 (The Register) | **REFERENCE**: its "temporal rules" idea (allow git push only if tests passed in the last 15 minutes, with a crash-safe event log) is worth copying into Majarra's audit log and approval rules. |

Sources read: https://github.com/anthropic-experimental/sandbox-runtime , https://ai-sdk.dev/docs/agents/policy-tool-approvals , https://github.com/cedar-policy/cedar , https://tollbit.theregister.com/ai-and-ml/2026/10/01/aws-offers-local-open-source-leash-for-agent-harnesses/5300578

## 3. MCP client, MCP registry, OAuth for MCP

| Project | Licence | Stack | Activity | Verdict and why |
|---|---|---|---|---|
| MCP TypeScript SDK v2 (`@modelcontextprotocol/client`) https://github.com/modelcontextprotocol/typescript-sdk | Apache-2.0 for new code, older code MIT | TypeScript | 13.6k stars (Oct 2026 copy); v2 released 27 Jul 2026, implements the 2026-07-28 spec; v1.x gets fixes for 6 months | **ADOPTED** (PR 154): the SDK's Client and Streamable HTTP transport now carry Majarra's MCP connections, behind Majarra's own fetch guard and stdio process rules. |
| MCP Registry https://github.com/modelcontextprotocol/registry | licence file present, type not shown on page | Go | 7.5k stars (Dec 2026 copy), still "preview", API frozen at v0.1 since Oct 2025 | **ADAPT**: read its public API to fill Majarra's connector catalogue, but cache results because the page warns of breaking changes or data resets. |
| MCP "Client Best Practices" guide https://modelcontextprotocol.io/docs/draft/develop/clients/client-best-practices | spec docs | n/a | Oct 2026 copy | **ADAPT**: follow its progressive discovery and caching advice (see area 17). |

Sources read: https://github.com/modelcontextprotocol/typescript-sdk , https://github.com/modelcontextprotocol/registry , https://modelcontextprotocol.io/docs/draft/develop/clients/client-best-practices

## 4. Browser automation for agents, and human checks

| Project | Licence | Stack | Activity | Verdict and why |
|---|---|---|---|---|
| Playwright MCP https://github.com/microsoft/playwright-mcp | Apache-2.0 | TypeScript | 38.9k stars (Oct 2026 copy) | **ADAPT**: its accessibility-snapshot approach (no pixels) and `--cdp-endpoint` option fit Majarra's own Electron browser; reuse the snapshot format, keep Majarra's session partition and no-password rules. |
| Stagehand https://github.com/browserbase/stagehand | MIT | TypeScript, Python, Go | 25.5k stars (Sep 2026 copy) | **ADAPT**: `act`, `extract`, `observe` with self-healing is a good API shape; it runs on a local Chrome, but its action cache is a Browserbase server feature, so build Majarra's own cache. |
| browser-use https://github.com/browser-use/browser-use | MIT | Python (3.11+), raw CDP | 121.8k stars (Nov 2026 copy), pins 1.0.8 | **REFERENCE**: Python and cloud-oriented; its captcha solving and stealth are Browser Use Cloud features, which Majarra should not copy anyway. |
| Steel Browser https://github.com/steel-dev/steel-browser | Apache-2.0 | TypeScript, Puppeteer/CDP, Docker | 8.0k stars (Dec 2026 copy) | **REFERENCE**: a session server with live viewer and replay; Majarra already owns its browser, and Steel's stealth and fingerprint plugins are the wrong direction for a safety-first app. |

Human checks: none of these projects is a good model for Majarra. The honest pattern is the one Majarra already has: stop at the check and hand control to the person. Stealth and captcha-solving services (Browser Use Cloud, Steel's stealth plugins) can break site terms.

Sources read: https://github.com/microsoft/playwright-mcp , https://github.com/browserbase/stagehand , https://github.com/browser-use/browser-use , https://github.com/steel-dev/steel-browser

## 5. Windows desktop control via UI Automation

| Project | Licence | Stack | Activity | Verdict and why |
|---|---|---|---|---|
| Windows-MCP https://github.com/CursorTouch/Windows-MCP | MIT | Python 3.13+ | 7.0k stars (Sep 2026 copy) | **ADAPT**: copy its tool list (Click, Type, Snapshot, WaitFor, App, Clipboard and so on) and its accessibility-tree-first design, but do not bundle Python; it also exposes PowerShell and Registry tools that Majarra should gate hard or leave out. |
| Microsoft UFO (UFO2 desktop agent) https://github.com/microsoft/UFO | MIT | Python | 10.2k stars (Nov 2026 copy); UFO2 is LTS, UFO3 Galaxy in development | **REFERENCE**: good research on mixing UIA, Win32 and COM calls, too heavy to embed. |
| FlaUI https://github.com/FlaUI/FlaUI | MIT | .NET (C#) | 3.2k stars (Nov 2026 copy) | **ADAPT** (optional): if Majarra's UIA layer needs a sturdier core, a small FlaUI helper exe spoken to over stdio is a sound option. |
| nut.js https://github.com/nut-tree/nut.js | not named on page; "still open source" | Node.js | 2.9k stars (Oct 2026 copy) | **KEEP OURS**: prebuilt packages now need a paid subscription token, and it is mouse/keyboard/image based rather than UIA. |

Sources read: https://github.com/CursorTouch/Windows-MCP , https://github.com/microsoft/UFO , https://github.com/FlaUI/FlaUI , https://github.com/nut-tree/nut.js

## 6. Scheduling, routines and durable jobs in Node

| Project | Licence | Stack | Activity | Verdict and why |
|---|---|---|---|---|
| croner https://github.com/Hexagon/croner | MIT | TypeScript, zero dependencies | 2.6k stars (Sep 2026 copy), docs show v10 | **ADOPT**: tiny, handles time zones and daylight saving correctly, has overrun protection and pause/resume; Majarra keeps its own SQLite job table and uses croner only to compute next run times. **ADOPTED** 11.1.0 in PR 158. |
| Vercel Workflow (`workflow`) https://github.com/vercel/workflow | Apache-2.0 | TypeScript | 2.6k stars (Dec 2026 copy) | **REFERENCE**: durable steps that suspend while waiting are exactly Majarra's "jobs", but the page only shows Next.js usage and self-hosting on Postgres. |
| DBOS Transact TS https://github.com/dbos-inc/dbos-transact-ts | MIT | TypeScript | 1.4k stars (Oct 2026 copy) | **REFERENCE**: excellent durable workflows, queues, cron and durable sleep, but Postgres only, which is wrong for a light desktop app. |
| durably https://github.com/coji/durably | MIT | TypeScript, SQLite/libSQL/Postgres | 20 stars (Sep 2026 copy) | **REFERENCE**: same idea on SQLite with lease-based recovery, but too young to depend on. |

Verdict for the area: **KEEP OURS** for the durable job engine (node:sqlite plus evidence checks), **ADOPT croner** for cron parsing.

Sources read: https://github.com/Hexagon/croner , https://github.com/vercel/workflow , https://github.com/dbos-inc/dbos-transact-ts , https://github.com/coji/durably

## 7. Long-term memory for agents

| Project | Licence | Stack | Activity | Verdict and why |
|---|---|---|---|---|
| mem0 https://github.com/mem0ai/mem0 | Apache-2.0 | Python core, `mem0ai` Node SDK | 68.1k stars (Oct 2026 copy) | **ADAPT**: borrow its retrieval mix (semantic + BM25 + entity matching, time-aware), but it needs an LLM for every write and is not built around per-fact human approval. |
| Graphiti (Zep) https://github.com/getzep/graphiti | Apache-2.0 | Python, needs Neo4j/FalkorDB/Neptune | 32.5k stars (Nov 2026 copy) | **ADAPT** (idea only): its "facts with validity windows, invalidated not deleted, each linked to its source" maps well onto approved facts; the graph database is too heavy. |
| Letta https://github.com/letta-ai/letta | Apache-2.0 | now Letta Code (npm `@letta-ai/letta-code`) | 25.4k stars (Nov 2026 copy); old V1 server retired to an archive branch | **REFERENCE**: moved to a coding-agent harness; not a library to embed. |

Verdict for the area: **KEEP OURS** (SQLite with per-fact approval is a feature none of these have), add BM25 via SQLite FTS5 and validity dates.

Sources read: https://github.com/mem0ai/mem0 , https://github.com/getzep/graphiti , https://github.com/letta-ai/letta

## 8. Skills and agent instruction packs

| Project | Licence | Stack | Activity | Verdict and why |
|---|---|---|---|---|
| Agent Skills spec (agentskills.io) and anthropics/skills https://github.com/anthropics/skills | Apache-2.0 stated for many skills; check each folder's licence file | Markdown `SKILL.md` + scripts | 198.1k stars (Nov 2026 copy) | **ADOPT** the format: `SKILL.md` with `name` and `description` frontmatter is now the shared standard (Hermes, Superpowers and others use it), so Majarra's recorded skills should save in it. |
| Superpowers https://github.com/obra/superpowers | MIT | Markdown skills | 329.4k stars (Nov 2026 copy); supports Claude Code, Codex, Copilot CLI, Gemini CLI, OpenCode, Hermes Agent and more | **ADAPT**: offer it as an importable pack for coding bots, with Majarra's own skill review step before install. |

Warning from the OpenClaw world: a skill runs with the agent's full authority. Unit 42 (June 2026) found malicious skills on ClawHub that scanners missed, and earlier campaigns reported 341. Majarra should show a skill's files and ask before install, and never auto-install from a public hub.

Sources read: https://github.com/anthropics/skills , https://github.com/obra/superpowers , https://unit42.paloaltonetworks.com/openclaw-ai-supply-chain-risk/

## 9. Multi-agent orchestration

| Project | Licence | Stack | Activity | Verdict and why |
|---|---|---|---|---|
| OpenAI Agents SDK JS https://github.com/openai/openai-agents-js | MIT | TypeScript | 4.0k stars (Nov 2026 copy) | **ADAPT**: copy its handoff, guardrail and tracing concepts; Majarra's bots are CLI engines, not SDK agents, so the runtime itself does not fit. |
| Mastra https://github.com/mastra-ai/mastra | Apache-2.0 core, `ee/` folders under a paid enterprise licence | TypeScript | 29.4k stars (Nov 2026 copy) | **REFERENCE**: its suspend/resume workflows for approvals are good design, but it is a whole framework and the `ee/` split needs care. |
| LangGraph.js https://github.com/langchain-ai/langgraphjs | MIT | TypeScript | 3.4k stars (Oct 2026 copy) | **REFERENCE**: graph plus checkpoint model is solid, but it pulls in the LangChain stack. |

Verdict for the area: **KEEP OURS** (rooms, handoff, pipelines over CLI engines), borrow vocabulary from the OpenAI Agents SDK. CrewAI and AutoGen are Python and were not checked further.

Sources read: https://github.com/openai/openai-agents-js , https://github.com/mastra-ai/mastra , https://github.com/langchain-ai/langgraphjs

## 10. Local speech to text and text to speech (offline, Arabic)

| Project | Licence | Stack | Activity | Verdict and why |
|---|---|---|---|---|
| sherpa-onnx https://github.com/k2-fsa/sherpa-onnx | Apache-2.0 | C++ with Node.js addon examples; Windows x64/x86/arm64 | 15.5k stars (Oct 2026 copy) | **ADOPT**: one ONNX runtime for STT (Whisper, Moonshine, SenseVoice), TTS (Piper and VITS voices, Kokoro mentioned) and VAD, under a permissive licence, so Majarra can drop separate Python or GPL engines. |
| whisper.cpp https://github.com/ggml-org/whisper.cpp | MIT | C/C++; CUDA, Vulkan, AMD HIP | 55.0k stars (Nov 2026 copy) | **ADOPT** (for heavy STT): Vulkan and HIP builds run on AMD cards, and multilingual Whisper handles Arabic. |
| Piper (now OHF-Voice/piper1-gpl) https://github.com/OHF-Voice/piper1-gpl | GPL-3.0 | C++/Python | 6.2k stars (Nov 2026 copy) | **REFERENCE**: the engine is now GPL, but the voice models live separately in rhasspy/piper-voices (repo tagged MIT), including Arabic `ar_JO-kareem` low and medium, and sherpa-onnx can run Piper voices. |
| Moonshine https://github.com/moonshine-ai/moonshine | MIT code and most models; some legacy non-English models under a non-commercial licence | C++/Python/JS | 11.3k stars (Oct 2026 copy) | **REFERENCE**: fast streaming STT, but the page does not mention Arabic, so do not rely on it for Arabic. |
| faster-whisper https://github.com/SYSTRAN/faster-whisper | MIT | Python, CUDA only for GPU | 26.2k stars (Oct 2026 copy) | **KEEP OURS / skip**: Python and NVIDIA-only GPU, a poor fit for an AMD Windows desktop. |

Dec 12 update: voice input is built on sherpa-onnx (npm `sherpa-onnx-node` 2.0.4, 16.6k stars) with Whisper turbo, Cohere Transcribe and Whisper small; Moonshine's Arabic models are non-commercial, so they are out. docs/trials/T12-voice.md has the full comparison.

Check the licence and quality of the specific Arabic Piper voice before shipping it; the Hugging Face page I read shows only the repo-level MIT tag. Kokoro's Arabic support was not confirmed on any page I read.

Sources read: https://github.com/k2-fsa/sherpa-onnx , https://github.com/ggml-org/whisper.cpp , https://github.com/OHF-Voice/piper1-gpl , https://huggingface.co/rhasspy/piper-voices/tree/main/ar/ar_JO/kareem , https://github.com/moonshine-ai/moonshine , https://github.com/SYSTRAN/faster-whisper

## 11. Document generation in JS (docx, pptx, PDF with Arabic)

| Project | Licence | Stack | Activity | Verdict and why |
|---|---|---|---|---|
| Electron `webContents.printToPDF` https://www.electronjs.org/docs/latest/api/web-contents | MIT (part of Electron) | built in | Dec 2026 docs | **ADOPTED** (PR 155): documents are printed from escaped HTML in a hidden window with JavaScript off, in a session that loads only that page, as tagged PDFs with an outline; the hand-written Latin-only writer is the fallback. |
| docx https://github.com/dolanmiu/docx | MIT | TypeScript | 6.0k stars (Nov 2026 copy), v9 in examples | **KEEP OURS** unless the in-house writer hits gaps; the README does not mention RTL or bidi, so it does not solve Arabic on its own. |
| PptxGenJS https://github.com/gitbrent/PptxGenJS | MIT | TypeScript, JSZip | 6.4k stars (Dec 2026 copy) | **ADAPT**: it lists "RTL text" as a feature, so study how it writes RTL runs into slide XML, or adopt it if the in-house pptx writer grows. |
| pdfmake https://github.com/bpampuch/pdfmake | MIT | JavaScript | 12.4k stars (Dec 2026 copy) | **KEEP OURS**: no RTL or Arabic shaping mentioned. |

Sources read: https://www.electronjs.org/docs/latest/api/web-contents , https://github.com/dolanmiu/docx , https://github.com/gitbrent/PptxGenJS , https://github.com/bpampuch/pdfmake

## 12. Meeting bots and meeting summarization

| Project | Licence | Stack | Activity | Verdict and why |
|---|---|---|---|---|
| Meetily https://github.com/Zackriya-Solutions/meetily | MIT | Tauri (Rust) + Next.js; Whisper or Parakeet; Vulkan Whisper on Windows | 32.3k stars (Oct 2026 copy), 0.4.1 pre-release | **ADAPT**: records mic plus system audio on the PC with no bot joining the call, which is the privacy-friendly pattern Majarra's meeting notes should copy. |
| Vexa https://github.com/Vexa-ai/vexa | Apache-2.0 | Docker stack, faster-whisper | 2.9k stars (Oct 2026 copy), v0.12 | **REFERENCE**: real bots for Meet, Teams and Zoom, but a Docker Compose stack with a GPU transcription service is too heavy for a light desktop app; could be an optional external connector. |
| Attendee https://github.com/attendee-labs/attendee | licence type not shown on page | Python/Django, Postgres, Redis | 780 stars (Oct 2026 copy) | **REFERENCE**: Zoom only today, needs Postgres, Redis, AWS settings and a Deepgram key. |

Sources read: https://github.com/Zackriya-Solutions/meetily , https://github.com/Vexa-ai/vexa , https://github.com/attendee-labs/attendee

## 13. Chat-channel bridges (Slack, Telegram, WhatsApp)

| Project | Licence | Stack | Activity | Verdict and why |
|---|---|---|---|---|
| Slack Bolt for JS https://github.com/slackapi/bolt-js | MIT | TypeScript | 2.9k stars (Sep 2026 copy) | **KEEP OURS / ADOPT if not already**: the official library; tagged for Socket Mode, which suits a desktop app with no public webhook. |
| grammY https://github.com/grammyjs/grammY | MIT | TypeScript, Node and Deno | 3.8k stars (Dec 2026 copy) | **ADOPT** for a Telegram channel: long polling works from a PC with no server. |
| Chat SDK (Vercel) https://github.com/vercel/chat | MIT | TypeScript | 2.5k stars (Nov 2026 copy) | **ADAPT**: one card/thread model across Slack, Teams, Discord, Telegram, WhatsApp and more is a good abstraction, but its starter is webhook based, which needs a public endpoint. |
| Baileys https://github.com/WhiskeySockets/Baileys | MIT | TypeScript | 11.0k stars (Sep 2026 copy) | **REFERENCE**: unofficial WhatsApp Web client; the maintainers warn about WhatsApp's terms, so it is a risk for a trust-first app. |
| OpenClaw channel layer https://github.com/openclaw/openclaw | MIT | TypeScript/Node | see Free alternatives | **ADAPT**: its "unknown senders must be paired and approved" rule is a good default for any Majarra channel. |

Sources read: https://github.com/slackapi/bolt-js , https://github.com/grammyjs/grammY , https://github.com/vercel/chat , https://github.com/WhiskeySockets/Baileys , https://github.com/openclaw/openclaw

## 14. Recording browser workflows into replayable skills

| Project | Licence | Stack | Activity | Verdict and why |
|---|---|---|---|---|
| Workflow Use https://github.com/browser-use/workflow-use | AGPL-3.0 | Python + JS extension | 4.3k stars (Dec 2026 copy), "very early development" | **REFERENCE**: same idea as Majarra's recorder (record once, replay with variables, fall back to an agent when a step breaks), but AGPL and not production ready. |
| rrweb https://github.com/rrweb-io/rrweb | MIT | TypeScript | 20.3k stars (Nov 2026 copy) | **ADAPT**: good for recording a full session for the audit log or a replay viewer, not for producing actions. |
| Playwright codegen https://github.com/microsoft/playwright | Apache-2.0 | TypeScript | 100.6k stars (Nov 2026 copy) | **ADAPT**: its recorder's locator choices (role and text first) are the right way to make recorded steps survive page changes. |

Sources read: https://github.com/browser-use/workflow-use , https://github.com/rrweb-io/rrweb , https://github.com/microsoft/playwright

## 15. Secret storage and password manager integration

| Project | Licence | Stack | Activity | Verdict and why |
|---|---|---|---|---|
| Electron `safeStorage` (async API) https://www.electronjs.org/docs/latest/api/safe-storage | MIT (Electron) | built in | Dec 2026 docs | **ADOPTED on Windows and macOS (PR 156)**: DPAPI and Keychain through `encryptStringAsync`/`decryptStringAsync`, because the sync methods are removed in Electron 46. On Linux the async encryptor picks its own provider (portal, Secret Service or a fallback with a built-in key), has no KWallet provider, and does not say which it used, so Linux keeps the sync calls and still refuses `basic_text`. |
| keytar https://github.com/atom/node-keytar | MIT | native Node | archived 15 Dec 2022 | **KEEP OURS / drop**: archived and read-only. |
| @napi-rs/keyring https://github.com/Brooooooklyn/keyring-node | MIT | Rust via napi-rs | 106 stars (Oct 2026 copy) | **REFERENCE**: a keytar replacement if a true OS credential entry is ever needed; small project. |
| 1Password JS SDK https://github.com/1Password/onepassword-sdk-js | MIT | TypeScript + WASM core | 110 stars (Sep 2026 copy) | **ADAPT** (optional connector): desktop-app auth lets the user approve access in 1Password; keep Majarra's rule that bots never type passwords, so use it only to fill through the browser layer, never to show values to the model. |

Sources read: https://www.electronjs.org/docs/latest/api/safe-storage , https://github.com/atom/node-keytar , https://github.com/Brooooooklyn/keyring-node , https://github.com/1Password/onepassword-sdk-js

## 16. Token and cost tracking

| Project | Licence | Stack | Activity | Verdict and why |
|---|---|---|---|---|
| LiteLLM price table `model_prices_and_context_window.json` https://github.com/BerriAI/litellm | licence type not shown on the page I read (unverified: MIT outside an enterprise folder) | JSON file, 3.89 MB | repo 61.3k stars (Oct 2026 copy) | **ADOPT** (data only, after checking the LICENSE file): the de facto shared price list; pin a revision and ship a trimmed copy, as ccusage does. **ADOPTED** in PR 158: LiteLLM 1.113.3 from PyPI, licence checked (MIT outside `litellm/enterprise/`), trimmed to six providers. |
| ccusage https://github.com/ryoppippi/ccusage | MIT | TypeScript + Rust | 19.5k stars (Nov 2026 copy) | **ADAPT**: it already parses local logs of Claude Code, Codex, Copilot CLI, Gemini CLI, OpenCode, Hermes Agent, OpenClaw and more; reuse its log readers to show exact cost per bot even for subscription engines. **SKIPPED** (Dec 12): the readers open `~/.claude` and `~/.codex`, which the token audit forbids, and ccusage 20 ships as a native binary. List prices from the pinned price file cover the same need. |
| tokencost https://github.com/AgentOps-AI/tokencost | MIT | Python | 2.0k stars | **REFERENCE**: Python, own price table. |

Sources read: https://github.com/BerriAI/litellm , https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json , https://github.com/ryoppippi/ccusage , https://github.com/AgentOps-AI/tokencost

## 17. Context and prompt efficiency

| Project | Licence | Stack | Activity | Verdict and why |
|---|---|---|---|---|
| MCP Client Best Practices (progressive discovery, code mode) https://modelcontextprotocol.io/docs/draft/develop/clients/client-best-practices | spec docs | n/a | Oct 2026 copy | **ADAPT**: give bots a `search_tools` meta-tool once tool definitions pass 1 to 5 percent of context, connect MCP servers only when a skill needs them, and keep the tools array stable to keep prompt caching. |
| GitHub Copilot CLI tool search https://docs.github.com/en/copilot/concepts/agents/copilot-cli/tool-search | docs | n/a | Sep 2026 copy | **ADAPT**: a practical threshold (about 30 tools) before deferring tools. |
| Microsoft Agent Framework compaction https://learn.microsoft.com/en-gb/agent-framework/agents/conversations/compaction | not stated on page | .NET, Python, Go | experimental, Oct 2026 copy | **ADAPT**: its pipeline (collapse old tool results first, then summarize, then sliding window, then hard truncate) is a clean recipe for Majarra's own long-running jobs and rooms. |

Note: the CLI engines compact their own sessions, so Majarra mainly needs this for what it injects itself (memory, skills, connector tools, room transcripts).

Sources read: the three pages linked above.

## 18. Auto-update and packaging for Electron

| Project | Licence | Stack | Activity | Verdict and why |
|---|---|---|---|---|
| electron-builder / electron-updater https://github.com/electron-userland/electron-builder | MIT | TypeScript | 14.7k stars (Sep 2026 copy) | **KEEP OURS** (already used): publishes to GitHub Releases, S3 and DigitalOcean Spaces. |
| update.electronjs.org https://github.com/electron/update.electronjs.org | not shown on page | hosted service | 703 stars (Oct 2026 copy) | **REFERENCE**: free, but needs a public GitHub repo and signed macOS builds, so it cannot update Majarra's unsigned Mac build; Windows only would work. |

I could not read the electron-builder auto-update page (site error), so I do not state its macOS signing rules here; Squirrel-based macOS updates generally need a signed app (unverified for this review).

Sources read: https://github.com/electron-userland/electron-builder , https://github.com/electron/update.electronjs.org

## 19. Chat UI and command palette for React

| Project | Licence | Stack | Activity | Verdict and why |
|---|---|---|---|---|
| assistant-ui https://github.com/assistant-ui/assistant-ui | MIT (optional paid cloud) | React, shadcn-style, Base UI or Radix | 12.9k stars (Oct 2026 copy) | **ADAPT**: custom runtime support, tool-call UI and inline approvals match Majarra; RTL is not mentioned, so test Arabic before adopting. |
| cmdk https://github.com/pacocoursey/cmdk | MIT | React | 13.2k stars (Nov 2026 copy), 156 commits, 31 open PRs | **ADOPT** if the palette is hand-rolled: small, unstyled and widely used; activity looks slow, so pin a version. |

Sources read: https://github.com/assistant-ui/assistant-ui , https://github.com/pacocoursey/cmdk

## 20. Mobile companion and remote control

| Project | Licence | Stack | Activity | Verdict and why |
|---|---|---|---|---|
| Happy https://github.com/slopus/happy | MIT | mobile (iOS, Android, web), desktop, CLI, relay server | README read Nov 2026; star count not read | **ADAPT**: end-to-end encrypted relay between phone and desktop, supports Claude Code, Codex, Grok, Gemini and any ACP agent; copy the encrypted relay design for Majarra's "approve from phone". |
| T3 Code https://github.com/pingdotgg/t3code | MIT (code; not the trademarks) | one server, desktop/web/phone clients | README read Dec 2026; "17,700+ stars" (unverified, from a search title) | **ADAPT**: reach the PC over LAN or Tailscale with no Majarra-run cloud, which keeps the "runs on your PC" promise. |

Sources read: https://raw.githubusercontent.com/slopus/happy/main/README.md , https://raw.githubusercontent.com/pingdotgg/t3code/main/README.md

## 21. Browser-agent reliability benchmarks for a nightly run

| Project | Licence | Stack | Activity | Verdict and why |
|---|---|---|---|---|
| Online-Mind2Web https://github.com/OSU-NLP-Group/Online-Mind2Web | MIT code, CC BY 4.0 data | Python | 219 stars; tasks updated 15 May 2026 | **ADOPT** (data + judge idea): 300 live tasks on 136 popular sites with WebJudge (87.4 percent agreement with humans per the page); pick a safe, read-only subset nightly. |
| BrowserGym https://github.com/ServiceNow/BrowserGym | licence type not shown | Python | 1.5k stars (Dec 2026 copy) | **REFERENCE**: one harness for MiniWoB, WebArena, WorkArena and more; these need self-hosted sites, so use them for occasional deep runs, not nightly. |
| WebVoyager https://github.com/MinorJerry/WebVoyager | not stated | Python | not shown | **REFERENCE**: 643 tasks on 15 sites with a GPT-4V judge; older, and many tasks act on live sites. |

Keep nightly runs read-only (no sign-ins, no purchases) so the test matches Majarra's own safety rules.

Sources read: https://github.com/OSU-NLP-Group/Online-Mind2Web , https://github.com/ServiceNow/BrowserGym , https://github.com/MinorJerry/WebVoyager

## 22. Local model runtimes

| Project | Licence | Stack | Activity | Verdict and why |
|---|---|---|---|---|
| Ollama https://github.com/ollama/ollama | MIT | Go | 188.1k stars (Nov 2026 copy) | **ADOPT** (as an optional external engine): the most common local runtime; detect it on the PC rather than bundling. |
| llama.cpp https://github.com/ggml-org/llama.cpp | MIT | C/C++; Vulkan, HIP, CUDA | 132.5k stars (Oct 2026 copy) | **ADOPT** (as an engine): `llama-server` is OpenAI-compatible and HIP/Vulkan cover AMD cards. |
| node-llama-cpp https://github.com/withcatai/node-llama-cpp | MIT | TypeScript + native | 2.2k stars (Nov 2026 copy) | **ADAPT**: in-process option with Metal, CUDA and Vulkan if Majarra ever wants a built-in small model (for routing or summaries). |
| lmstudio-js https://github.com/lmstudio-ai/lmstudio-js | MIT (SDK) | TypeScript | 1.8k stars (Oct 2026 copy) | **ADOPT** (thin connector): talk to LM Studio if installed; the page does not say the LM Studio app itself is open source. |

Sources read: https://github.com/ollama/ollama , https://github.com/ggml-org/llama.cpp , https://github.com/withcatai/node-llama-cpp , https://github.com/lmstudio-ai/lmstudio-js

---

## Free alternatives: OpenBot, dusk bot, OpenClaw, Hermes Agent, Grok Bot

The owner confirmed the names on 2026-12-12:
- **"OpenBot"** is **OpenBot at openbot.run** (Synthetify Labs, Poland). The first draft guessed OpenClaw; that was
  wrong. OpenClaw stays below as a separate free option.
- **"DiskBot"** is **dusk bot** (dusk.bot, github.com/DuskBotAI/duskbot), as guessed. Its feature list (named bots with their own job, memory and computer, routines, approvals before risky steps, rooms with handoffs, login vault, MCP) is the closest match to Majarra of anything I found.

| | OpenClaw | dusk bot | Hermes Agent | Grok Bot (SpaceXAI with Cursor) |
|---|---|---|---|---|
| What it is | Self-hosted assistant you talk to through chat apps; gateway on your machine | Desktop app for a team of named bots, each with its own browser and desktop | Open agent with memory, self-written skills, many terminal backends | Hosted "AI coworker" bots that operate apps and sites |
| Licence / price | MIT, free | PolyForm Noncommercial 1.0.0 (source available, not open source); Free personal tier, Plus $20/mo, Pro $50/mo, team and work licences paid | MIT, free; optional Nous Portal plans $0 to $200/mo | Closed; included with Cursor Ultra ($200/mo), Cursor Premium Teams ($120 per seat per month) or SuperGrok Heavy ($300/mo); waitlist otherwise |
| Stack and platforms | TypeScript/Node 24+, plus Rust and native apps; Windows, Mac, Linux, iOS, Android companions | Electron + React + Node + SQLite (same family as Majarra); Windows 10/11 without admin, Mac, Linux, phone app | Python with JS UI parts; native Windows (no WSL needed), Mac, Linux, desktop app | Mac, Windows, Linux, iOS; Android coming; each bot gets its own computer environment and keeps working with the laptop closed |
| Engines | models and harnesses as plugins; ACP agent | sign-in engines incl. Claude Code, Codex, Gemini, Grok, Copilot, Cursor, OpenCode, plus API keys, Ollama, LM Studio | many providers; has an ACP adapter folder | not user selectable; automatic router, models not named |
| Safety | exec approvals stacked on tool policy and allowlists; unknown chat senders must be paired; host tools run unsandboxed unless configured; ClawHub had hundreds of malicious skills reported in 2026 | approval prompts before sending, buying, deleting; live view and take control | command approval and allowlist mentioned; container sandbox backends | bots "learn when to ask"; no specific safety mechanisms described |
| Activity | about 394.9k stars, 130k+ commits (Nov 2026 copy) | 6 stars, v0.2.12 (Nov 2026 copy) | about 263.7k stars (Nov 2026 copy) | early beta from 11 Aug 2026 |

What each does well:
- **OpenBot** (openbot.run, home page read 2026-12-12): free desktop app for a team of agents on your own computer
  (Mac 13+, Windows 10+, Linux AppImage x64/arm64), iOS and Android apps that connect to the PC, a Chrome extension,
  WhatsApp guide. Engines: Codex, Claude Code, Gemini, Grok, OpenCode, Cursor, Cline, any ACP agent (Goose, Qwen
  Code), OpenAI-compatible endpoints, Ollama, LM Studio; subscriptions used directly. Agents hand off work, queue
  messages, share channels with human teammates, run workflows with approval steps, and switch to a backup model
  when a plan hits its limit. Agents read and change files, run commands, use the network and drive the browser
  without asking each time; the page says to give only trusted tasks and keep backups, and describes no sandbox.
  Licence PolyForm Noncommercial 1.0.0; personal use $0, work licence and OpenBot for Teams (managed always-on
  servers) priced on request.
- **OpenClaw**: by far the biggest community, 20+ chat channels, phone and desktop "nodes" with voice and camera, MIT licence. Best if you want to text your agent from WhatsApp or Signal.
- **dusk bot** (home page read 2026-12-12): almost the same product idea as Majarra, already shipping on Windows, Mac, Linux and phone, with an optional cloud so bots run while the PC sleeps, and 60+ app connections. Free $0 on your PC; Plus $20 a month and Pro $50 a month run bots in its cloud; work use needs Pro (one person) or a team licence ($30 a month for 2 seats, $20 per extra member).
- **Hermes Agent**: strongest "learns over time" story (agent-curated memory, session search, skills it writes and improves itself), native Windows, many sandbox backends, built-in scheduler with delivery to chat apps.
- **Grok Bot**: polished, always-on cloud computers per bot, teach-by-showing routines, a "Chief of Staff" bot that delegates, backed by Cursor.

Where a person would still pick Majarra:
- **On-PC safety first**: ask-before-risky-step rules, spend caps, a kill switch and an audit log as core features. OpenClaw runs host tools unsandboxed by default and its skill hub has a malware history; Grok Bot describes no concrete controls.
- **Exact cost**: Majarra shows real cost per bot and caps it. None of the four pages describes per-bot spend caps; Grok Bot's own coverage flags unclear usage limits.
- **Any subscription in one app**: shared with dusk bot and partly Hermes; Grok Bot gives no model choice.
- **Arabic and RTL**: none of the four pages mentions Arabic or RTL support. On-PC Arabic voice is a real differentiator.
- **Light Windows app**: an Electron app with no Python or Docker, unlike Hermes (Python) and OpenClaw (Node gateway plus companions).
- **Truly open source, Apache-2.0**: OpenBot (PolyForm Noncommercial) and dusk bot both need a paid licence for work use; Grok Bot is closed and costs $120 to $300 a month.
- **You choose what runs on its own**: in Majarra routine steps (commands, files, browsing) can run freely through Always allow and per-bot Ask first rules, and only steps that can't be undone (send, pay, delete) stop for a yes. OpenBot draws no such line.

Where Majarra is behind (honest list):
- **Reach and trust signals**: OpenClaw and Hermes have hundreds of thousands of stars, big skill ecosystems and many contributors; Majarra is new.
- **Always-on**: dusk bot and Grok Bot keep bots running in the cloud when the PC sleeps; Majarra stops when the PC does.
- **Channels**: OpenClaw (20+) and Hermes (Telegram, Discord, Slack, WhatsApp, Signal, email) reach far more chat apps than Majarra's Slack DM bots.
- **Mobile**: OpenBot, OpenClaw, dusk bot, Grok Bot and Hermes all have phone apps or phone access; Majarra has none yet.
- **Backup model and browser extension**: OpenBot falls back to another model when a plan runs out and has a Chrome extension; Majarra has neither.
- **Self-improving skills**: Hermes writes and refines its own skills; Majarra records skills but does not yet improve them automatically.
- **Polish of teach-by-showing**: Grok Bot's routine teaching and Chief of Staff delegation are similar to Majarra's skills and rooms, but backed by a large team.

Sources read: https://openbot.run/ , https://github.com/openclaw/openclaw , https://docs.openclaw.ai/tools/exec-approvals , https://unit42.paloaltonetworks.com/openclaw-ai-supply-chain-risk/ , https://dusk.bot/ , https://www.everydev.ai/tools/dusk-bot , https://github.com/DuskBotAI/duskbot , https://hermesagent.com/ , https://github.com/NousResearch/hermes-agent , https://venturebeat.com/marketing-tech/spacexais-grok-bot-turns-agents-into-persistent-digital-coworkers-that-can-operate-your-apps-for-120-per-month
