# Majarra on the web: design

Status: draft 2 for the owner, 2026-12-24, after two reviews. Build plan: `plan.md` next to this file.
Look: `docs/superpowers/specs/2026-12-24-living-planets-design.md` and `docs/design/v3-prototype/`.

## 1. What the website is

The desktop app is free, open source, runs on the person's own PC with their own AI plans, and works fully without
an account. The website has two jobs and no others:

1. **Front door.** Show what Majarra is, honestly, and hand over the installer.
2. **Account.** Optional. A list of the person's PCs, and whatever they chose to show there.

No page starts a bot, stops a bot, answers an approval, reads a chat or opens a file. Someone who takes over a
website account gets an email address, PC names and the few numbers the person chose to send. They get no way into a
PC. That property is worth more than any feature that would break it.

Vendor tokens (Anthropic, OpenAI, GitHub, Google, xAI, Cursor) are never read, stored or sent, by the site or to it.

### Two stages, two plans

| Stage | What is live | What it needs |
|---|---|---|
| 1. Front door | Landing, download, pricing, privacy, terms | Vercel and a domain. No database, no cookies, no account code |
| 2. Accounts | Everything else | Supabase, Resend, Turnstile, checked legal pages, and a desktop release that can link |

Stage 1 is built, launched and finished on its own. **In stage 1 no page speaks of an account of ours, except for one
sentence: "There is no account."** Stage 2 adds its pages and sentences behind one switch, `ACCOUNTS=on`. An account
before the app can link to it would be an empty room, so stage 2 opens with a desktop release.

## 2. Look

The site uses the app's own parts from one shared package, `packages/look`: colours, type, planets, the sky with its
orbits and hand-over light, the composer row and the approval card. The site supplies data and its own positions for
small screens; it draws none of these a second time.

- Dark only. Page `--bg`, raised areas `--raise`, hairlines `--line`. Text `--ink`, `--ink-2`, `--mute`.
- `--sun` means "needs you" and nothing else, on the site as in the app.
- Main button: `--ink` fill, `--on-ink` text. One per view.
- Mona Sans everywhere; titles at width 112% and weight 620. JetBrains Mono only for commands, codes and checksums.
- Sizes: the app's 12.5, 14, 15.5, 17, 22, 32, plus one display size for the landing: `clamp(34px, 5vw, 60px)`.
  Reading text on the site is 17px at up to 66 characters.
- The one bold thing is the sky at the top of the landing page. Everything after it is quiet: text, hairlines and one
  real screenshot of finished work. No feature-card grid, no icons in circles, no logo wall, no quotes from users.
- Planets appear in two places only, where they mean something: the landing sky and the link check.
- Sections are separated by space and a hairline, and laid out by what they hold.
- No middle dots, long dashes, all-caps labels, pixel art, decorative gradients, accented words in headings or
  arrows on buttons.

Motion: the sky, and the app's own rules elsewhere (view change 120 to 300 ms, transform and opacity only). Nothing
animates on scroll. One "Pause motion" button is always in the sky; it stops the planets and the steps together and
stays pressed while the visitor moves around the site. Reduced motion stops the sky and keeps every word.

Access: WCAG 2.2 AA. Text 4.5:1, control edges 3:1, 2px `--ink` focus ring, 40px targets on touch, usable at 320px
and at 200% zoom, everything reachable by keyboard, skip link first.

Speed, set before the sky is built: on the landing at 390px with a 4 times slower processor, largest paint under 2.5 s,
layout shift under 0.1, scripts under 200 KB compressed, and no single task over 200 ms while the sky runs.

## 3. Pages

| Address | Page | Stage |
|---|---|---|
| `/` | Landing | 1 |
| `/download` | Download | 1 |
| `/pricing` | Pricing | 1 |
| `/privacy`, `/terms` | Drafts, section 9 | 1 |
| `/.well-known/security.txt` | How to report a security problem | 1 |
| `/sign-up`, `/sign-in`, `/reset` | Forms, each with its code step on the same page | 2 |
| `/welcome` | Onboarding | 2 |
| `/link` | "Link this PC?" opened by the app | 2 |
| `/account` | Your PCs: limits, last 30 days, paired servers and connected apps of each | 2 |
| `/account/security` | Account and security: name, email, plan, password, two-step, sessions, download, delete | 2 |

Two account pages, not six. A person with one PC and the default switches would find four of six pages empty. Every part
the owner listed is here as a section with its own heading and address (`/account#usage-...`, `/account/security#plan`).
Billing gets a page of its own only when something is for sale.

The task calls one part "connectors". The app calls them "Connected apps", so the site does too. "Devices" is shown
as "Your PCs", the word the app uses.

Header: wordmark, Download, Pricing, GitHub, and from stage 2 "Sign in" (or "Your PCs").
Footer: Download, Pricing, Privacy, Terms, Security, GitHub, "Apache-2.0" (only while the repository holds that licence
file, which it does not today), and the build's date.

## 4. Landing

Real copy. `[ ]` marks a value filled at run time.

### 4.1 The sky (first screen)

> # A team of AI bots on your own PC
> Free for Windows. It uses the AI plans you already pay for. By default it asks you before it pays, sends or publishes.
>
> [Download for Windows] [Watch a job]

Before the first release: [Watch a job] is the main button, [Follow the release on GitHub] the second, and under them
"Not released yet."

Under the headline, the sky: four living planets around a sun, drawn by the app's own renderer, not a video.

**The first frame is defined.** The page opens on job 1, stopped at step 4: Operator is eclipsed and says "Needs you",
two others are working, and the approval card is open. A still picture of the page already shows what is different here.
"Watch a job" starts job 1 from its first step.

> Pick a job and watch
> - Make a website for my photo studio
> - Plan three days in Lisbon under 600 euros
> - Send my invoices every Monday

And always visible, in `--ink-2`, not hidden behind an icon:

> This is a demonstration. The steps were written in advance. Nothing runs and nothing is sent. In the app the same
> planets show your real bots.

It is a choice of three, not a text box. A text box would promise that the site understands anything typed into it.

**What a job shows:** a working planet turns faster; one moon per helper; a hand-over sends a small light along the orbit;
at the step that counts one planet is eclipsed with a `--sun` rim, and the approval card rises in the app's own shape. The
job waits. The visitor answers. Then a short result, and all planets rest. The words are "Idle", "Working",
"Working, 3 helpers" and "Needs you"; the moons are only the picture of the helpers.

**The jobs.** Bots not named in a row are idle. "Light" is the hand-over.

Job 1, `studio`, "Make a website for my photo studio":

| # | Planets | Light | Line | ms |
|---|---|---|---|---|
| 1 | General working | | General reads the job and splits it up | 2200 |
| 2 | Researcher working, 3 helpers | General to Researcher | Researcher looks at 12 photo studio sites and notes what they show first | 3400 |
| 3 | Researcher working, 1 helper; Builder working, 2 helpers | Researcher to Builder | Builder makes three pages: work, prices, contact | 3400 |
| 4 | Researcher working; Builder working, 1 helper; Operator needs you | Builder to Operator | Operator wants to put the site online at northlight.example. Builder checks the pages at phone size meanwhile | waits |

Card: "Put this site online?" "Anyone with the address can see it." [Put it online] [Not now]
Yes: "The site is online. Three pages, 14 photos, one contact form." No: "Not put online. The site is ready in your folder."

Job 2, `trip`, "Plan three days in Lisbon under 600 euros":

| # | Planets | Light | Line | ms |
|---|---|---|---|---|
| 1 | General working | | General splits the trip into travel, rooms and days | 2000 |
| 2 | Researcher working, 4 helpers | General to Researcher | Researcher compares flights and rooms for three dates | 3600 |
| 3 | Researcher working, 1 helper; Builder working | Researcher to Builder | Builder puts the best ones in a plan and adds them up: 540 euros | 3000 |
| 4 | General working; Operator needs you | Builder to Operator | Operator filled in the form at hotel-rua.example and stops. General writes the days meanwhile | waits |

Card: "Send this booking request?" "It gives the hotel your name and dates." [Send] [Do not send]
Yes: "Request sent. The three-day plan is ready, 540 euros in all." No: "Nothing was sent. The three-day plan is ready, 540 euros in all."

Job 3, `invoices`, "Send my invoices every Monday":

| # | Planets | Light | Line | ms |
|---|---|---|---|---|
| 1 | General working | | General finds four clients to bill in your sheet | 2000 |
| 2 | Builder working, 4 helpers | General to Builder | Builder makes four invoices | 3200 |
| 3 | General working; Researcher working | Builder to Researcher | Researcher checks the amounts against last month while General writes four emails | 3000 |
| 4 | Operator needs you | General to Operator | Operator is ready to send four emails from studio@northlight.example | waits |

Card: "Send 4 emails to your clients?" "Each has one invoice attached." [Send 4 emails] [Keep as drafts]
Yes: "Four emails sent." No: "Four drafts kept. Nothing was sent."
Then, after either: "Repeat this every Monday at 09:00?" with a switch. On, it shows: "Coming up: Monday 09:00, Send my
invoices. Routines run while your PC is on and Majarra is open. For now they need [a Claude plan,] an API key or a model
on your own PC. The emails still wait for your yes."

Under every card: "Pretend: nothing leaves this page." All names, numbers and sites are invented, use reserved `.example`
addresses, and are never used as claims elsewhere on the page.

**Touch.** Drag a planet and it spins with the finger, then eases back. Press it (or focus it and press Enter) and a small
panel shows its text and its line of the moment. Dragging adds nothing that a press does not also give.

| Planet | Panel text |
|---|---|
| General (sky) | Takes the job, splits it, and brings the result together. |
| Researcher (oasis) | Reads sites and files, and says where each fact came from. |
| Operator (rose) | Uses websites and apps for you. It asks before every step until you change that. |
| Builder (gold) | Makes pages, sheets and documents. You add a bot like this yourself; Majarra starts you with the other three. |

**For everyone:** the steps are also a real list, announced politely, so the job can be followed without seeing it. With
reduced motion the planets rest and the job moves one step per press of "Next step". Without WebGL the plain planets
show. Without JavaScript the list and card text of job 1 are printed and the page is complete.

**Small screens.** The job picker sits directly above the sky. Sky, current step (one line) and approval card are one block
that fits a 844px high screen; the full list is folded under it. Pressing a job brings that block into view, without
animation under reduced motion. The four planets take places of their own (two rows of two, around the sun) so names never
overlap; the prototype's orbits do collide at 390px.

### 4.2 What it does

> ## What the bots do
>
> **Each bot has a job.** Majarra starts you with three: General, Researcher and Computer operator. Change them or make
> your own, up to [8].
>
> **They split the work.** One bot takes the job, asks others for parts of it, and brings the result together.
>
> **They repeat it on a schedule.** Every Monday, every hour, or once at a time you choose. Routines run while your PC is
> on and Majarra is open. For now they need [a Claude plan,] an API key or a model on your own PC.
>
> **They remember what you let them.** You can read, change and delete everything a bot remembers.

A two-column text list, no cards. Under it one wide, real screenshot, taken by the build from the app with sample data:
**a chat that finished a job**, with its folded steps, the result card, and the work panel open on the page it made. The home
screen would only repeat the sky. Caption: "A finished job, with sample data." At 390px a second, narrow picture of the
same state (`<picture>`), whose text is 12px or more.

### 4.3 Your own plans

> ## It runs on the AI plans you already have
> Majarra starts the official tools you signed in to. It does not see your password or your sign-in, and it does not
> resell anyone's AI.

| You have | Jobs you start | Routines |
|---|---|---|
| Claude, through Claude Code (gated) | Yes | Yes |
| ChatGPT, through Codex | Yes | No |
| GitHub Copilot | Yes | No |
| OpenCode | Yes | No |
| Google Antigravity, Grok Build, Cursor | Chat only | No |
| A model's own API key | Yes, paid to that provider | Yes |
| A model on your own PC, through Ollama or LM Studio | Yes, nothing to pay | Yes |

> We only allow what we found each provider's terms to allow, so this table can change. Checked on [date of the last
> terms check].

The Routines column is `allowUnattended` in the app's `engine-policy.ts` and `agents.ts`. A test compares the two.

**The Claude gate.** The owner asks Anthropic in writing before a public release (handover). Until a yes is in, the constant
`CLAUDE_PLAN_CONFIRMED` is false, and the site does not claim or show **that Majarra runs on a Claude plan**: no table row,
no words "a Claude plan" in the routines lines, no Claude plan or model in the screenshot or the demonstration. The gate does
not cover naming other products: "Already have dots or Claude Duet?" and "They come with your plan" stay.

### 4.4 You stay in charge

> ## You decide what a bot may do alone
> Unless you change it, a bot asks before it pays, sends or publishes something, or deletes anything outside its own
> folder, and it shows exactly what will happen. You can allow more: for one bot, for one kind of step, or for a set time
> with God mode, where it can also pay up to a limit you type in. One button stops everything.
>
> With an API key you can give each bot a daily cap in money. On a plan, Majarra shows how much of its limit is left, when
> the tool reports it.

Beside it, the approval card from the sky, still, as a picture of the real thing.

### 4.5 Your PC

> ## Kept on your PC, not with us
> Chats, files, memory and keys are saved on your computer. To do a job, a bot sends the AI provider you chose what it
> needs, which can include parts of your files, pages and screens it reads. Apps, servers and phone alerts you connect get
> what you send through them. None of it comes to us. There is no account.

In stage 2 the last sentence becomes: "You do not need an account. If you make one, it starts with nothing switched on.
[Read exactly what an account can hold]"

### 4.6 If you already have something like this

From the current page, shortened, with its checked date. The facts are checked again before publishing. The two lines
about the Gulf and about teams are left out: neither is true of the app today.

> ## Already have dots or Claude Duet?
> Fair question. They come with your plan and work in the vendor's cloud. If you use one vendor and want a helper that
> keeps working while your PC is off, they are the better deal, and you have already paid for them.
>
> Majarra makes sense when one of these is true:
> - **You pay for more than one AI.** One set of bots, rooms, routines and approvals across all of them. A bot on one
>   can check the work of a bot on another.
> - **You keep running out of one plan.** Majarra knows the last limit each plan reported and, if you turn it on, moves
>   the next run to a plan with room.
> - **The work is on your own PC.** Your files, your Windows apps, the sites you are signed in to.
> - **You want to know what was used.** A record for each bot, room and routine.
>
> **When Majarra is not the better choice.** One vendor, no files on your PC, and all you want is a helper that is always
> on in your phone. Use what your plan already includes. We have nothing to sell you.
>
> We checked the facts about dots and Duet on 2026-12-12. They can change.

### 4.7 Free

> ## Free, and you can read the code
> The app is free and open source under Apache-2.0. A paid version for teams may come later. There is no price and no
> date for it.
>
> [Download for Windows] [Read the code]

No section of measured numbers: a millisecond per turn answers no question this reader has. The measurement stays in the
repository's docs.

### 4.8 Claims and where each is proved

Checked by hand against the app that ships, before the page goes live, and again for each release that touches these files.

| Claim | Proof |
|---|---|
| Asks before it pays, sends, publishes, or deletes outside its folder, unless you change it | `packages/core/src/policy/approval-policy.ts`, `packages/shared/src/yes-rules.ts`, default level in `core/src/store/bots.ts`; one real run on each tool named in the table, because each tool decides itself what it hands to Majarra for a yes |
| You can allow more; God mode pays up to a limit | `packages/core/src/policy/god-mode.ts` |
| A cap in money works with an API key only | `packages/core/src/ledger/bot-budget.ts`, `isSubscriptionEngine` |
| Up to 8 bots | `MAX_BOTS`, read by the page |
| Three starting bots | `packages/core/src/store/starter-team.ts` |
| Routines need the PC on and Majarra open | `routineHonest` in the app's `en.json` |
| Which tools do jobs and routines | `engine-policy.ts`, `acp/agents.ts` |
| Apache-2.0 | A `LICENSE` file in the repository |

## 5. Download

The page asks the project's public GitHub releases on the server, at most every ten minutes. It never guesses.

**No release yet:**

> # Majarra for Windows
> **Not released yet.** We will not give a date we cannot keep. When the first version is out, this page shows it.
> To hear about it, open the project on GitHub and choose Watch, Custom, Releases.
> [Open the project on GitHub]

**Released:**

> # Majarra for Windows
> [Download Majarra [version]]
> [size], for Windows 10 and 11, 64-bit. No administrator rights needed.
>
> On a phone or a Mac? Open this page on your Windows PC: [address] [Copy]
>
> **Windows will warn you.** This installer is not code-signed yet, so Windows shows "Windows protected your PC".
> To go on, press More info, then Run anyway.
>
> **Check the file (optional)** (folded)
> *Who built it.* With GitHub's command-line tool installed, open PowerShell in your Downloads folder and paste this. It says
> whether our public build made this file:
> `gh attestation verify .\Majarra-Setup-[version].exe --repo [repo]`
> *Whether it arrived whole.* Paste this:
> `Get-FileHash .\Majarra-Setup-[version].exe`
> It should say `[sha256]`. This shows the download is complete and unchanged from the GitHub release, not who made it.
>
> **What you need:** an AI plan, an API key, or a model on your own PC. The [table on the front page] says what each can do.
> You do not need Python or Docker.
>
> **Your own server (optional):** keeps routines running while your PC is off. [How to set it up]

The phone line is shown to everyone; the page does not guess the visitor's system.

**GitHub did not answer:** "We could not read the release list just now. [See all versions on GitHub]". Never "not
released", because that would be wrong.

macOS and Linux: "Windows first. There is no date for other systems."

Windows versions and system needs are read from the release checklist when the first version ships, not from this draft.

## 6. Pricing

**Decision: nothing is paid at first.** The app costs us nothing per person to run, the AI is already paid by the
person, and an account holds a few kilobytes. Charging for the account would tax people for a list of their own PCs.
The later paid product is for teams (`docs/WHY-MAJARRA.md`) and has no price, so the page does not hint at one.

> # Free
> The whole app. Up to [8] bots at a time, on any Windows PC you own. No trial, and no paid switch hidden in Settings.
>
> **What you still pay, and to whom**
> Your AI plan or API key, to its provider. Your own server, if you rent one, to its host. Nothing to us.
>
> **An account is free too, and optional.** See from your phone how much of each AI plan is left, and which PCs you
> linked. *(stage 2 only)*
>
> **Later, for teams**
> We are thinking about a paid version for teams that share bots. It has no price and no date. What is free in the app
> today stays in the app.

The last sentence is a promise. The owner must agree to it before it is published (open question 4).

When there is a price, billing uses Paddle as merchant of record, behind `BILLING=on`. It is prepared in the plan's last
part and built only after the owner has set a product.

## 7. Account (stage 2)

### 7.1 Getting in

**Sign up** and **reset** have the same shape, because both prove the same thing: that this person reads this mailbox.

1. Email (and the bot check). [Send a code]
2. Same page: the eight-digit code from the mail, and a password (12 characters or more, any characters, paste allowed).
   [Make my account] or [Save and sign in]

The password is asked together with the code, never before it. Supabase keeps the first password given for an address that
was not confirmed yet, so a stranger could otherwise sign up with your address and a password of their own, and wait for you
to confirm it. Until the code is right, the account holds a random password that nobody has seen.

Sign up says above the form: "See from your phone how much of each AI plan is left, and which PCs you linked. You do not
need an account to use the app." Below it: "By making an account you agree to the terms. The privacy page says what we keep."

Codes, not links: mail scanners open links and use them up, and a code works when the mail is on the phone.

The answer is always the same, and takes the same time, whether or not the address has an account: "If this address can be
used, a code is on its way. If you already have an account, sign in or reset your password."

**A session that came from a mail code is good for one thing: choosing the password.** It opens no account page and no link
page, and ends after ten minutes. With two-step on, its code is asked before the new password is saved. Saving the password
ends all other sessions and sends a notice.

**Sign in.** Email, password. Then, if switched on, the six-digit code from the authenticator app. Wrong details: "That
email and password do not match." Nothing more.

**No social sign-in at first.** Each one adds a company that learns about the person and an account the owner must open.

**Bot check.** Cloudflare Turnstile on the three forms that send a code or take a password without being signed in. **Our
server checks the token itself, before anything reaches Supabase:** success, our hostname, and the form it was made for.
Supabase's own check cannot do this for us, because it lets every request made with the secret key through, and our
server needs that key to pass on the visitor's address. Supabase's check stays switched on as well, for anyone who calls the
project directly. If the check cannot load: "We could not check that you are a person. Allow challenges.cloudflare.com or
try another browser."

**Limits,** counted before each call, under a keyed hash of the email or person, so many internet addresses together get no
more tries than one:

| What | Limit |
|---|---|
| Mail codes typed, per email and purpose | 5 in 10 minutes |
| Passwords typed, per email, sign-in and "enter your password" together | 10 in 15 minutes |
| Authenticator codes, per person | 5 in 15 minutes |
| Mails with a code, per email, known or not | 1 a minute, 5 an hour |
| Mails with a code, per internet address | 30 an hour |
| Email changes started, per person | 3 a day |

Anyone can use up somebody else's tries on purpose. That costs the owner of the address a wait, never the account; people who
are signed in stay signed in.

**Onboarding** (`/welcome`, once, one page, everything can be skipped):

> # Welcome
> **What should we call you?** [name] Optional.
> **Link this PC.** In Majarra, open Settings, Majarra account, and press Link this PC. [Open Majarra]
> Nothing happened? Majarra may not be installed, or is an older version. [Download Majarra]
> [Go to my account]

"Open Majarra" is `majarra://settings/majarra-account`, a new address the app learns in the same release. It opens that
screen and does nothing else. People who arrive from the app's own "Link this PC" never see `/welcome` (7.3).

### 7.2 The account pages, and what a website can really know

Bots run on the person's PC, so the site knows only what the person typed, what signing in creates, and what a linked
PC was told to send. Each part says which.

| Part | Known for certain | Known only if a PC sends it | Never known |
|---|---|---|---|
| Name, email, plan | Email, chosen name, date made; "Free", later the state Paddle reports | | Card details (Paddle has them) |
| A PC | Name the person gave, system, app version, day linked, last day seen | Paired servers: name and kind | Hostname, files, what a bot is doing |
| Its usage | | Plan limits, to the hour; daily totals | What was asked, answers, bot names, money |
| Its connected apps | | Names from Majarra's own app list | Tokens, account names, what is in them |
| Security | Sessions, two-step state, account events | | |

With Plan limits on, the numbers show roughly when the person uses their AI plans. The app says so next to that switch.

**Your PCs** (`/account`), one block for each PC:

> # Your PCs
> ## My PC
> Windows, version 0.9.2. Linked on 3 March. Last seen today. [Rename] [Remove]
>
> **Limits** Sent today at about 14:00. This is not live.
> Codex, 5 hours: 62% used, resets at about 16:00
> Codex, weekly: 31% used, resets on Monday
>
> **Last 30 days** 212 runs, 31 goals finished [Show each day]
>
> **Paired servers** Home server, own server
> **Connected apps** Gmail, Notion, GitHub, and 2 of your own
>
> This PC does not send: daily totals. Switch it on in Majarra, Settings, Majarra account. [Open Majarra]
>
> Add and remove servers and apps in Majarra. This page cannot reach them.

A part that is switched off takes no space of its own; the one line "This PC does not send: ..." names them all. Limits are
shown per PC and never added up: two PCs on one AI plan report the same limit twice.

Remove asks first: "Remove My PC? It takes effect at once. Majarra keeps working on it, and what it sent here is deleted."

No PC yet: "No PC is linked. In Majarra, open Settings, Majarra account, and press Link this PC. [Open Majarra]", with the
same "Nothing happened?" line.

**Account and security** (`/account/security`):

> **Name** Sam [Change]
> **Email** sam@... [Change]
> **Plan** Free. There is nothing to pay and no card on file.
> **Password** [Change]
> **Two-step sign-in** Off. [Switch on]
> **Where you are signed in** Chrome on Windows, this browser. Firefox on Linux, last used yesterday.
> You are signed out after 30 days without a visit, and after 90 days in any case. [Sign out everywhere else]
> **What happened** the last 90 days: signed up, PC linked, two-step on, and so on.
> **Your data** [Download my data] [Delete my account]

- **"Enter your password to go on"** (and the authenticator code, if two-step is on) comes before each of these, every time:
  changing the email or the password, switching two-step on or off, adding or removing an authenticator, and deleting the
  account. A cookie or an unlocked browser is not enough to take the account.
- *Changing the email* needs two codes: one from the old address and one from the new. Then every other session ends and both
  addresses get a notice. Someone who has lost the old mailbox deletes this account and makes a new one: it holds only
  what a PC can send again. For an address already in use the page gives the ordinary answer, but the code to the old address
  does not come either, so a signed-in person can find out that an address is taken, three times a day at most.
  We accept that.
- *Two-step* is a code from an authenticator app. When switching on, the page says: "Add a second authenticator now, on
  another device. If you lose the only one, you lose this account. Majarra on your PC keeps working either way." There are no
  recovery codes at first: ones of our own would be the riskiest code on the site, guarding an email address and percentages.
  Supabase has them in its code but does not offer them to a site's users yet; if it does when stage 2 starts, use those.
- *Lost every authenticator:* nobody can open the account. Someone who writes from its address can have it deleted, after a
  notice to that address and seven days.
- *Sessions* come from Supabase's own table. One button for "everywhere else", not one per row: Supabase offers all, others
  or this one. The 30 and 90 days are checked by our own database function on every request.
- *Passkeys* are left for later: Supabase calls them experimental, and they are tied to the final domain.
- *Download my data* gives one JSON file with every row that belongs to the person.
- *Delete* also asks for the word "delete". It removes every row from our database at once and unlinks all PCs. Majarra on the
  PC is not touched. The page adds: "Copies stay for a limited time in backups, technical logs and mail we sent you. The
  privacy page says how long."

### 7.3 Linking a PC

The app opens the default browser, the person signs in there, and a one-time code comes back. The app never sees the
website password.

1. In Majarra: Settings, Majarra account, "Link this PC". The person can change the PC's name ("My PC" by default; the
   computer's real name is never filled in).
2. The app makes, for this attempt only, a PKCE verifier and its S256 challenge, a random state, and a one-time
   listener on `127.0.0.1` on a random port. It opens
   `https://[site]/link?challenge=...&state=...&port=...&platform=windows` and waits 30 minutes.
3. **Not signed in, the most common first time:** the page says "Link this PC to a Majarra account" with [Make an account]
   and [Sign in]. The link is kept through sign-up, the mail code, two-step and sign-in. `/welcome` is skipped and does not come
   later. The person lands back here.
4. Signed in, they see:

   > # Link this PC?
   > Majarra on your PC shows two planets. Link only if they are the same as these:
   > (Rose planet with 3 moons) (Silver planet with no moons)
   > This PC will be listed in your account. Once a day it sends its Majarra version, and nothing else until you switch it on
   > there.
   > [Link this PC] [Cancel]
   > If you did not press "Link this PC" in Majarra just now, press Cancel.

   The two planets come from the challenge, so app and page draw them without talking to each other. They help the
   person notice a stranger's link. The protection itself is the code and the verifier.
5. On "Link this PC" the site makes a 12-character code, keeps only its hash, ties it to the challenge and the person,
   and shows the code for ten minutes, counted from now:

   > # Go back to Majarra
   > [Finish in Majarra]
   > If that does not work, type this code in Majarra: `K7QF 4MTX 9R2B`
   > Type it only in Majarra on your own PC. We never ask for it.

   The button is an ordinary link to `http://127.0.0.1:[port]/linked?code=...&state=...` in a new tab, so the code stays
   on screen if a browser, a firewall or a remote desktop gets in the way. Whether every browser on Windows lets an `https`
   page open such a link is tested by hand before stage 2 opens. The typed code must work always.
6. The app checks the state, makes an Ed25519 key pair and posts verifier, code, public key, PC name, system and app
   version. The site hashes the verifier, compares, and stores the PC with its public key. Five wrong codes or ten
   minutes close the attempt.
7. The listener sends that tab to `/account`, where the PC is now listed with "Next: choose in Majarra what this PC shows
   here." The app comes to the front with the four switches, Plan limits first, all still off, each with its preview.

From then on every request is signed with the PC's key over method, path, time, a once-only number and the body's hash:
the scheme the app already uses for the person's own server, with its own prefix `majarra-account/1`. There is no
bearer token to steal from a log.

**Why not Supabase's own OAuth server:** it needs exact redirect addresses (our port is random) and can only end access
for all PCs together, not one.

**What is stored where**

| Where | What |
|---|---|
| PC, encrypted by Windows (`safeStorage`) | The private key. This stops other people who use the PC, not other programs you run. So the key's file and the app's settings also join the paths a bot never reads without your yes, and God mode refuses |
| PC, settings | Device id, account email and PC name for display, the four switches |
| Site | PC name, system, app version, public key, day linked, last day seen |
| Browser | An HTTP-only sign-in cookie for the site. No PC key, no code after use |

**Ending it.** *Remove* on the site deletes the row, and the next request from that PC is refused. The app then says
"This PC was removed from your account", deletes its key and switches all four switches off. *Unlink* in the app does the
same from the other side; offline, it deletes the key at once and says "Your account may still list this PC. Remove it
there." Changing the password does not unlink PCs; the page says so and links to the list.

**What a stolen PC key can do:** read the account's email and that PC's name, and overwrite the numbers that PC sends.

### 7.4 Exactly what leaves the PC

Not linked: nothing goes to the site. Linked, with all switches off: the row in the table above and, once a day, "still in
use" with the app version. Like any request, this shows the site's host the PC's internet address.

Four switches in the app, all off, each next to "See exactly what is sent", which shows the real body before it goes:

| Switch | Sent | How often | Not sent |
|---|---|---|---|
| Plan limits. "This shows roughly when you use your AI plans." | Engine, percent used, window length, reset time and report time, both to the hour. Two plans on one engine are two lines without names | When changed, at most hourly | Plan name, vendor account, minutes |
| Daily totals | For each of the last 30 days: runs, goals finished, tokens per engine | Daily | Prompts, answers, bot names, costs |
| Paired servers | The name you gave and the kind | Daily, and when changed | Address, keys, status |
| Connected apps | Names from Majarra's own app list, and a count of others | Daily, and when changed | Tokens, accounts, the names of your own ones |

The site keeps the last body only and overwrites it; there is no history beyond the 30 days inside the totals. Switching
off deletes it from the site. The site refuses bodies with any field not in this table, and times that are not whole hours.
Main decides and builds what is sent; the window only shows it. A test compares this table's fields with the schema.

## 8. Data

Supabase in Frankfurt, one schema `majarra`, not exposed through Supabase's Data API. The browser never talks to
Supabase; only our server does. The full SQL is in the plan and was run on PGlite.

| Table | Holds | Who can read or change it |
|---|---|---|
| `profiles` | Chosen name, onboarding done | The person: own row |
| `devices` | Linked PCs with their public key | The person: own rows; may rename and delete; cannot read the key column |
| `shared` | One row per PC and switch, last body | The person: read own. Written only for a signed device request |
| `link_requests` | Challenge, hash of the code, tries, end time | Nobody directly. Two functions |
| `device_nonces` | Used once-only numbers, five minutes | Nobody directly |
| `activity` | What happened: kind, name, time | The person: read own |
| `password_sessions` | Which sessions from a mail code have chosen a password | Nobody directly. One function |
| `rate_limits` | Counters by hashed key, one day | Nobody directly |
| `checkouts`, `subscriptions` (with billing) | Who started which checkout; Paddle's ids, state, dates | The person: read own subscription. Written only by functions |

Row level security is on for all of them. Rules:

- A signed-in person sees rows where `user_id` is theirs, **and** only while that sign-in session still exists and is
  not too old, **and** only after the second step if they switched two-step on, **and** only once a session that came from a mail
  code has chosen a password. So "Sign out everywhere else" works at once, and a stolen password without the code reads nothing.
- The web server logs in as `majarra_web`, which can do nothing by itself. Each transaction steps down to
  `majarra_user`, `majarra_device` or `majarra_billing`. The device and billing roles can only call named functions.
- The Supabase secret key is used for two things only: passing the visitor's real address for rate limits, and deleting an
  account. One file holds it.
- Everything points at `auth.users` with `on delete cascade`.
- Activity older than 90 days is deleted, and so are addresses that were typed and not confirmed within 7 days.

Sign-in itself (passwords, mail codes, sessions, second step) is Supabase Auth's. We write none of that cryptography.

Mail, through Resend: sign-up code, reset code, email-change codes (sent by Supabase through Resend), and our notices:
new PC linked, password changed, email changed, two-step switched on or off, account deleted. Plain text
plus simple HTML, no pictures, no open or click tracking, no marketing mail.

No analytics, no trackers, no outside fonts, no cookie banner, because the only cookies are for signing in.

**What we cannot delete at once.** Vendors keep copies for a while, and the privacy page must say so:

| Vendor | What stays | How long | How sure |
|---|---|---|---|
| Resend, United States | Every mail we sent, with its content | 30 days | A reviewer read it on Resend's pages; the owner confirms |
| Supabase | Backups | 7 days on Pro, 14 on Team | Supabase's docs, 2026-12-24 |
| Supabase | Technical logs with email address and actions | [days for the chosen plan] | The owner confirms |
| Supabase | `auth.audit_log_entries`, not tied to the person's row, so deleting leaves it | Avoided: the owner switches off "Write audit logs to the database" | Supabase's docs |
| Vercel | Request logs with internet address | [days for the chosen plan] | The owner confirms |

## 9. Privacy and terms: drafts

**Drafts. The owner must have both checked by a lawyer before they go live,** for where the owner is based and for the
EU and UK. `[ ]` marks what only the owner can fill in. The site refuses to switch accounts on while a `[ ]` is left.

### Privacy (draft)

Stage 1 shows only the blocks marked 1, and "There is no account."

> # Privacy
> Last changed: [date]. Responsible: [legal name], [address], [contact email].
>
> **The app.** (1) Your chats, files, memory and keys are saved on your computer. We do not receive them. To do a job, a bot
> sends the AI provider you chose what it needs, which can include parts of your files, pages and screens it reads, under that
> provider's terms. Apps, servers and phone alerts you connect get what you send through them. The app looks for new
> versions on GitHub, which sees your internet address as any site does. [Check against the app's real list of outside
> requests before publishing.]
>
> **This website.** (1) Our host, Vercel, handles your request and keeps technical logs with your internet address for [days].
> We use no analytics, no advertising and no trackers. We set no cookies [stage 2: until you sign in].
>
> **If you make an account.** We keep your email, your password as a hash we cannot read, the name you choose, where and
> when you are signed in (browser and internet address), and a list of account events for 90 days. If you switch two-step
> sign-in on, Supabase keeps the secret your authenticator app uses. We need these to give you the account and keep it safe.
> To stop guessing, we keep a scrambled form of your internet address and email address for a day. If you type an address and never
> confirm it, we delete it after 7 days.
>
> **If you link a PC.** We keep the name you give it, its system, the Majarra version, a public key, the day you linked
> it and the last day it was seen. A linked PC tells us once a day that it is still in use and which Majarra version it has.
> Like any request, this shows our host your internet address.
>
> **If you switch it on, and only then.** [the table from section 7.4]. Switch it off and it is deleted.
>
> **What we never have.** Your chats, your files, what your bots remember, your bots' names, your passwords or sign-ins
> for AI providers and apps.
>
> **Who helps us.** Supabase keeps the account data in [Frankfurt, Germany]. Vercel serves the site. Resend sends
> the mail and stores it in the United States. Cloudflare checks that you are a person on forms that take your password or
> send you a code, and sees your internet address and browser details there ([Cloudflare's Turnstile privacy addendum]).
> [Paddle, when something is for sale: Paddle is the seller and handles payment.]
> [How data may leave your country, and on what legal ground.]
>
> **How long.** Deleting your account removes it from our database at once. Copies stay for a limited time: mail we sent
> you, [30] days at Resend; technical logs, [days] at Supabase and [days] at Vercel; backups, [days].
>
> **Your choices.** Download or delete your account on its Account and security page, at any time. To ask anything else, or to
> complain, write to [contact email]. (1) You can also complain to [data protection authority]. (1)
>
> **Children.** The account is not for anyone under [age].

### Terms (draft)

> # Terms
> Last changed: [date]. Between you and [legal name].
>
> **The app** is free software under the Apache License 2.0. That licence, not this page, says what you may do with it.
>
> **The account** (stage 2) is free and optional. Use a real email address, keep your password to yourself and do not try to get
> into anyone else's account or overload the site.
>
> **Your bots act for you.** You choose their jobs and what they may do without asking. You are responsible for what you ask
> them to do and for keeping to the terms of the AI providers, sites and apps you connect. AI makes mistakes. Check what matters.
>
> **Other companies.** Your AI plan is between you and its provider. We are not that provider and do not speak for it.
>
> **No promises beyond the law.** The site [and the account] come as they are. [Stage 2: We may change or end the account; if
> we end it we tell you by email [days] days before and you can download your data.] [Limits of liability, for the owner's country.]
>
> **Ending it.** (stage 2) You can delete the account at any time. We may close one that breaks these terms, and we say why.
>
> **Law.** [country and courts]. If you are a consumer, the rights your own country gives you stay.

When something is for sale, a refund page joins them: Paddle wants terms, refunds and privacy linked from the site.

## 10. Wireframes

`( )` is a planet, `[ ]` a button, `_` a field. Widths 1440 and 390. Content column 1120 on the landing, 720 for
reading, 440 for forms, 960 for the account.

### Landing, 1440 (first frame, before any press)

```
Majarra                                                    Download  Pricing  GitHub
------------------------------------------------------------------------------------
A team of AI bots on your own PC
Free for Windows. It uses the AI plans you already pay for. By default it asks you
before it pays, sends or publishes.              [Download for Windows] [Watch a job]

      .        ---------------------------------             | Making a website
   .      ----   (Researcher)            .      ----         | 1 General reads the job
       ---        Working                       ---          | 2 Researcher looks at 12
     --                      * sun                     --    |   photo studio sites
      ---  (General)                    (Builder)    ---     | 3 Builder makes three pages
        ----  Idle       (Operator)  Working, 1 helper       | 4 Operator wants to put the
  .          ---------    Needs you   -----------        .   |   site online  < now
                                                             | [Pause motion] [Start again]
        | Put this site online?                         |
        | Anyone with the address can see it.           |
        | [Put it online] [Not now]                     |
        | Pretend: nothing leaves this page.            |

 Pick a job and watch
 [Make a website for my photo studio] [Plan three days in Lisbon ...] [Send my invoices ...]
 This is a demonstration. The steps were written in advance. Nothing runs and nothing is sent.
------------------------------------------------------------------------------------
What the bots do
Each bot has a job.   ...            They split the work.  ...
They repeat it on a schedule. ...    They remember what you let them. ...
[       wide screenshot: a finished job, its result and the page it made       ]
------------------------------------------------------------------------------------
It runs on the AI plans you already have
You have                              Jobs you start          Routines
ChatGPT, through Codex                Yes                     No
...
------------------------------------------------------------------------------------
You decide what a bot may do alone                | approval card, still |
------------------------------------------------------------------------------------
Kept on your PC, not with us        (one column of text)
Already have dots or Claude Duet?   (two columns of text)
Free, and you can read the code     [Download for Windows] [Read the code]
------------------------------------------------------------------------------------
Download  Pricing  Privacy  Terms  Security  GitHub                       Apache-2.0
```

### Landing, 390

```
Majarra                       [Menu]
A team of AI bots on
your own PC
Free for Windows. It uses the AI
plans you already pay for. By default
it asks you before it pays, ...
[Download for Windows            ]
[Watch a job                     ]
Pick a job and watch
[Photo studio website            ]
[Three days in Lisbon            ]
[Invoices every Monday           ]
+- one block, at most 844 high --+
|    (Researcher)   (Builder)    |
|     Working        Working     |
|             * sun              |
|    (General)     (Operator)    |
|     Idle          Needs you    |
| 4 of 4  Operator wants to put  |
| the site online                |
| Put this site online?          |
| [Put it online] [Not now]      |
| [Pause motion] [Start again]   |
+--------------------------------+
[All steps v]
This is a demonstration. ...
--------------------------------
sections, one column; in the plans
table each row becomes name, then
"Jobs you start: Yes. Routines: No"
```

The approval card sits over the lower sky at 1440 and under the sky at 390. It never covers a planet's name.

### Download

```
1440, column 720                              390
Majarra for Windows                           Majarra for Windows
[Download Majarra 1.0.0]                      [Download Majarra 1.0.0      ]
84 MB, Windows 10 and 11, 64-bit              84 MB, Windows 10 and 11
On a phone or a Mac? ...  [Copy]              On a phone or a Mac? ...
Windows will warn you                         [Copy the address            ]
  text                                        Windows will warn you
[Check the file (optional) v]                 [Check the file (optional) v ]
What you need                                 What you need
Your own server (optional)                    Your own server (optional)
```

Version and size here only show the layout. Commands scroll inside their own box.

### Pricing

```
1440, column 720                              390: the same column, full width
Free
The whole app. Up to 8 bots at a time, ...
What you still pay, and to whom
Later, for teams
[Download for Windows]
```

One price needs no table, so there is none.

### Sign up, sign in, reset

One column of 440 in the middle, no picture; at 390 the same, full width.

```
Make an account
See from your phone how much of each AI plan is left, and which PCs you linked.
You do not need an account to use the app.
Email     ______________________
(bot check)
[Send a code]
By making an account you agree to the terms. ...
Have one? Sign in

then, same place:
Check your mail
If this address can be used, a code is on its way. ...
Code       ________               [Send a new code] (in 60 s)
Password   ______________________ [Show]   12 characters or more
[Make my account]

Sign in:   Email, Password [Show], (bot check), [Sign in], Forgot your password? Make an account
Two-step:  Code from your authenticator app ______  [Go on]   I lost my authenticator
Reset:     as sign up, with "Choose a new password" and [Save and sign in]
```

### Link

```
440 in the middle; at 390 the buttons are full width
Link this PC?
Majarra on your PC shows two planets. ...
   (Rose, 3 moons)   (Silver, no moons)
[Link this PC] [Cancel]
After: Go back to Majarra  [Finish in Majarra]  code K7QF 4MTX 9R2B [Copy]
```

### Account

```
1440, column 960                                        390
Majarra    Your PCs   Account and security   Sign out   Majarra                [Menu]
--------------------------------------------------      Your PCs   Account and security
Your PCs                                                --------------------------------
My PC                          [Rename] [Remove]        My PC
Windows, version ... Last seen today                    Windows, version ...
Limits           Sent today at about 14:00. Not live.   [Rename] [Remove]
Codex, 5 hours   [######----]  62%  resets about 16:00  Limits
Codex, weekly    [###-------]  31%  resets Monday       Codex, 5 hours
Last 30 days     212 runs, 31 goals  [Show each day]    [######----] 62%
Paired servers   Home server, own server                resets about 16:00
Connected apps   Gmail, Notion, GitHub, 2 of your own   ...
This PC does not send: daily totals. ...
--------------------------------------------------
Laptop                         [Rename] [Remove]
```

Two links fit side by side at 390 without scrolling. Account and security is a list of rows: label, value, one button; at
390 the button moves under the value. "Show each day" opens a table (day, runs, goals, tokens per engine) that becomes one
block for each day below 760px.

### Privacy, terms

One 720 column of headings and short paragraphs, contents list at the top; at 390 the same with 20px margins.
A draft carries a plain line at the top: "Draft. Not in force yet."

## 11. Words for things going wrong

| When | Words |
|---|---|
| Too many tries | Too many tries. Wait [minutes] minutes and try again. |
| Code wrong | That code is not right. Check the newest mail. |
| Code too old | That code has run out. Send a new one. |
| Password not saved after a right code | Your email is confirmed, but the password was not saved. Reset it to go on. |
| Session ended | You were signed out. Sign in to go on. |
| Our fault | Something went wrong on our side. Nothing was changed. Try again. |
| Link attempt over | This link has run out. In Majarra, press Link this PC again. |
| PC clock wrong | Your PC's clock is wrong by more than a minute. Set it and try again. |
| Page missing | There is nothing at this address. |

## 12. What the desktop app must add

Stage 1 needs two small things in the repository, not in the app: a `LICENSE` file (Apache-2.0) and build attestations in
`release.yml`. The rest is stage 2. No change to what bots may do. Everything below is hidden while the site's address in
`packages/shared/src/majarra-account.ts` is `null`, which it is until there is a domain.

**The name matters.** The app already has "Accounts": the person's AI accounts, with channels `accounts.*`. In the app
this new thing is therefore always "Majarra account", never "account" alone. On the site there is only one kind, so
"account" is clear there.

**Channels** (each in every channel list): `majarraAccount.get`, `majarraAccount.linkStart`,
`majarraAccount.linkCode`, `majarraAccount.linkCancel`, `majarraAccount.unlink`, `majarraAccount.setShare`,
`majarraAccount.preview`, `majarraAccount.sendNow`, and the push `majarraAccount.changed`.

**Main:** a link attempt (PKCE, listener on 127.0.0.1, state, 30 minutes), the key in the secret store, a signed client, a
sender that runs at most hourly and only for switches that are on, times rounded to the hour, and the key's
file and the app's settings on the list of paths a bot never reads without a yes.

**Address:** `majarra://settings/majarra-account`. It opens that screen, like the app's other addresses, and does nothing else.

**Screens:** Settings, Majarra account: not linked, waiting (two planets, code field, Cancel), linked (email, PC name, four
switches with their preview, Send now, Unlink), removed from the site, offline. Right after linking it opens by itself with
the four switches. Nothing else in the app mentions it: no badge, no reminder, no step in onboarding.

**Words:** the onboarding line "Majarra has no account and sends no usage data." becomes, when this ships: "You do not
need an account. Majarra sends us nothing unless you link this PC to one."

## 13. Decisions and open questions

Decided here: Next.js on Vercel, Supabase for sign-in and data, Resend for mail, Turnstile checked by our own server, Paddle
later; two plans, the front door first; signed requests instead of tokens; codes instead of mail links; the password asked
with the code; the password asked again before anything that could take the account; two account pages; no recovery codes of our own;
no analytics; no social sign-in; no passkeys at first; nothing paid; no "tell me when it is out" mailing list (GitHub's Watch
does it without us keeping addresses).

| # | Question for the owner | What happens if unanswered |
|---|---|---|
| 1 | Which domain? | Vercel's own preview address; accounts stay off |
| 2 | Legal name, address, contact for privacy and terms? (The repository has two spellings of a name; this draft guesses neither) | `[ ]` stays, and accounts cannot be switched on |
| 3 | Account data in Frankfurt? | Frankfurt. Mail copies are in the United States whatever we choose |
| 4 | May the pricing page promise "What is free in the app today stays in the app"? | The sentence is left out |
| 5 | Is the GitHub project public by launch, with an Apache-2.0 `LICENSE` file? | Stage 1 is built and waits; without the file the page does not say Apache-2.0 |
| 6 | Anthropic's written answer about Claude plans | The gate in 4.3 stays closed |
| 7 | Stage 1 before the first release? | Yes, with "Not released yet" |
| 8 | Paid hosting plans? A reviewer read in Vercel's terms that its free plan is only for personal or non-commercial use (not checked a second time). Supabase pauses a free project that is not used | Stage 1 on what the owner has; a paid Vercel plan before a team product is mentioned as for sale; a paid Supabase plan before stage 2 |
