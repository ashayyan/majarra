# Why Majarra, when my plan already has an always-on agent?

Date: 2026-12-12. Owner's question (his words): "why I will pay for the cloud when I can use my Codex subscription
to get dot and use dot as inside my subscription … The same question goes on Claude when they release … Duet."

This page gives the honest answer, what we changed in the product so the answer is true, and what we changed in
the cloud plan. Research sources are at the end; anything we could not confirm says so.

---

## 1. What the person already gets with their plan

| | OpenAI dots | Claude Duet |
|---|---|---|
| Announced | DevDay, 2026-09-29; Plus worldwide from 2026-12-02 | 2026-10-21; no waitlist from 2026-12-10 |
| Plans | Plus, Pro, Business, Enterprise | Pro, Max, Ultra, Team |
| Extra price | None for the first dot | None |
| Limits | Chatting with the dot doesn't use chat limits; each dot has its own daily work cap, "raised for now"; Codex or Work tasks it starts use the normal plan limits | Shares the plan's usage with the rest of Claude |
| Runs on | OpenAI's cloud computer and browser | Anthropic's cloud computer and browser |
| Your own PC | Opt-in, through the ChatGPT desktop app | Cloud browser; can start Claude Code sessions (own-PC control unconfirmed) |
| Schedules | Yes | Yes (morning brief, check-ins) |
| Apps | 4,000+ | 6,000+ |
| Models | OpenAI only | Anthropic only |
| Gulf | OpenAI data residency lists the UAE, not Saudi Arabia | Saudi availability unconfirmed; UAE was excluded on 2026-11-28 |

So the question is fair. **For one person on one vendor who wants a helper that keeps working while the laptop is
closed, dots or Duet is the better deal, and it is already paid for.** We say that plainly on the landing page.

## 2. The honest answer: when Majarra is the better choice

Majarra does not replace your subscription. It runs **on top of** it: the official Claude Code, Codex and Copilot
tools, signed in by you, on your own computer, plus API keys and local models. The desktop app is free and open
source (Apache-2.0). Pick Majarra when one of these is true:

1. **You pay for more than one AI.** A dot only uses GPT; Duet only uses Claude. Majarra puts all of them in one
   place: one set of bots, rooms, routines, memory and approvals across Claude Code, Codex, Copilot, Grok Build,
   API keys and local models. A Claude bot can hand work to a Codex bot, and a bot from one vendor can review
   another's work.
2. **You keep running out of one plan.** Majarra sees each plan's last reported limit and, if you turn it on,
   sends the next run to a plan that still has room (PR 183). No single vendor will do that for you.
3. **The work is on your own PC.** Your files, your apps, Windows apps with no web version, your signed-in sites.
   Majarra works there after you allow it, with a kill switch and a record of every step, instead of on a copy in
   someone's cloud.
4. **You want to know exactly what you spent.** Majarra keeps an exact ledger per bot, room and routine with hard
   caps, and shows where each plan's limit went. Vendors show estimates or nothing.
5. **Arabic and the Gulf.** Arabic-first screens and bots, Hijri dates, data that stays on your PC, and (for the
   paid team plan) hosting in the Kingdom and billing in riyals with mada.
6. **A team, not one person.** dots and Duet are personal agents. A business wants shared bots, an admin who
   approves, one audit trail and one invoice, across vendors.

And when Majarra is **not** the better choice: one vendor, no files on your PC, no team, and you only want an
always-on helper in your phone. We don't sell that person anything.

## 3. "But dots and Duet keep working when my laptop is off"

True, and Majarra's free answer is: **any computer you own and leave on is your always-on computer.** An old
laptop or a mini PC at home runs Majarra in the background, with your own subscriptions, which both vendors'
terms allow (the unmodified tool, signed in by you, on a machine only you control). PR 182 adds "Keep working
when the window is closed" and "Start with Windows, in the background", a tray icon, and keeps the PC awake only
when a routine is due. You reach it from Slack (PR 140) and phone alerts (PR 136) while you are away.

We will **not** sell "keeps working while your PC is off" as the reason to pay. It is free with dots and Duet, and
running a person's ChatGPT or Claude plan on our servers is not allowed or not confirmed (section 5).

## 4. What the paid cloud becomes

Old plan (ROADMAP R6, 2026-12-10): Cloud 49 SAR and Pro 99 SAR, sold as "bots keep working while your PC is off".
That pitch loses to a free dot. New plan:

| | Free | Majarra Teams (paid, later) |
|---|---|---|
| Who | One person | A company or team in the Gulf |
| Runs on | Your PC, or another computer you own (PR 182), or your own server (P10-B5) | An isolated runtime per team, hosted in the Kingdom, plus members' own PCs |
| Engines | Your subscriptions, API keys, local models | API keys and local-model endpoints in the hosted part; members' subscriptions stay on their own PCs |
| What you pay for | Nothing | Shared bots and skills, admin approvals and roles, one audit trail, PDPL-ready hosting, SAR invoices with VAT and mada, support |
| Price | 0 | Per seat, set after the load test and PDPL review (P10-Q1, P10-Q2) |

The "Cloud 49 SAR for one person" tier is dropped. A person who wants Majarra on a server they rent keeps the free
BYO server option.

## 5. Terms we depend on

- **Anthropic** (code.claude.com legal page, read 2026-12-12): you may sign in to the unmodified Claude Code with
  your own subscription, including where a platform hosts it. The platform must accept the Commercial Terms, must
  not change the binary, and must not pay for, resell or sit in the middle of your usage. It must not collect,
  store or relay Claude.ai credentials or session tokens. Majarra's desktop fits: you sign in through Anthropic's
  own flow and we never read the token files. A hosted Majarra running your Claude plan would need the Commercial
  Terms and a written check; until then the hosted part is API keys only.
- **OpenAI** (Sign in with ChatGPT terms, effective 2026-11-04): an app may use a Plus or Pro plan's Codex and
  Work usage when requests come from your own runtime or a remote runtime only you control, with your consent for
  background use, and with no relay of the plan to other tools or people. Our local app and a computer you own fit
  our reading. A managed cloud does not. We can apply to be a "Sign in with ChatGPT" app later (unconfirmed what
  that needs).
- We never pool, share or resell anyone's plan, and we never use one person's plan for another person's work.

## 6. What we built and what is next

Built now:
- PR 183: "Your plans" on the usage screen, and a bot option to use a backup plan right away when its own plan is
  out of room (P3-B12).
- PR 182: keep working in the background, start with Windows, tray, stay awake only while work is due (P5-B6).

Next, in order:
1. Landing page section "Already have dots or Claude Duet?" with section 2's list, both languages (P5-F3).
2. BYO server: Majarra's runtime on a Linux server or mini PC you alone control, paired to your desktop (P10-B5,
   P10-B2).
3. Majarra Teams after the load test, PDPL review and a payment provider (Phase 10, P12-T0 to T3).

Owner's calls, not ours: the team price, the hosting provider, and whether to apply to OpenAI's Sign in with
ChatGPT programme.

## Sources

- https://openai.com/index/introducing-dots/ (2026-09-29)
- https://help.openai.com/en/articles/20001530-getting-started-with-your-dot (read 2026-12-12)
- https://community.openai.com/t/dots-are-going-global-available-in-plus-pro-business-and-enterprise-worldwide/1424021 (2026-12-02)
- https://help.openai.com/en/articles/9903489-data-residency-and-compliance-for-chatgpt (read 2026-12-12)
- https://openai.com/policies/sign-in-with-chatgpt-terms/ (effective 2026-11-04)
- https://claude.com/resources/articles/claude-duet (2026-10-21, updated 2026-12-10)
- https://9to5mac.com/2026/12/10/claude-duet-drops-waitlist-expands-to-more-than-150-countries (2026-12-10)
- https://tbreak.com/claude-duet-outside-us/ (2026-11-28)
- https://code.claude.com/docs/en/legal-and-compliance (read 2026-12-12)
- https://code.claude.com/docs/en/routines (read 2026-12-12)
