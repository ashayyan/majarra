# Handover leftovers: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish what `handover.md` section 4 still asks for and packages 1 to 9 do not cover: a bot can put a website online and buy its domain after one clear yes, connected apps can be tested, voice works, and every release carries Windows, Mac and Linux.

**Architecture:** Majarra never holds a card. A purchase goes through an account the person connected (Vercel, Namecheap), and the payment method saved there pays. One reader in main turns a paying tool call or a goal's payment block into the same `Purchase`, and one card shows it. The rest are small, separate repairs.

**Tech stack:** zod, node:sqlite, Electron `desktopCapturer`, electron-updater (already a dependency), GitHub Actions, vitest, Playwright. No new package.

**Contract:** `2026-12-24-feature-contract-2.md` (this is package 10). It holds every channel, shape, table, error code and file owner; where this plan and the contract differ, the contract wins. **Spec:** `handover.md` section 4; `docs/ROADMAP.md` lines 536 to 653; `docs/TASKS.md`; `docs/research/feature-gaps-2026-12-24.md`. The one table is at the end of this file.

## Calls made

- **Pay through the connected account, not a payment provider.** A provider needs the owner's contract and a card vault. Vercel's own tools already quote, charge the account's card and register the domain. Majarra needs an exact card and a yes.
- **Vercel is the first host.** Its tools have plain names and a readable price. Cloudflare's API server has one tool that runs code, so a person would have to read JavaScript to say yes. Netlify has no vendor server in the registry (looked up today). Both also work through the host's own command-line tool, which owns its sign-in.
- **One yes for one purchase.** Today a yes to a goal's purchase is followed by a second card when the app is called, because `spend` is locked to ask. The first yes becomes a grant for that exact purchase, used once.
- **No spending caps outside God mode.** Every purchase already asks; a cap on top would only add a form. God mode keeps its own cap.
- **A price with no currency waits in God mode**, unless Majarra knows the tool. Today 11.25 US dollars counts as 11.25 riyals against a riyal cap (`god-apps.ts:19`).
- **A tool that runs code always asks**, also at Full access, and in God mode it is parked. Its price cannot be read, so it would pass the spending cap. Otherwise Cloudflare's `execute` could buy a domain with no card.
- **The copy of the database before an update is package 9 Task 1.** This plan had it too; one is enough, and that one also covers opening the copy.
- **`paused` goes away as a bot state.** Nothing sets it. A pause exists for routines (tray) and God mode (its own screen), and each says so there.
- **`usage.setPlanPrice` goes away.** The owner wants plan limits, not money, and nothing shows the price. The table `plan_price` stays; an old migration is never edited.
- **Voice: Whisper turbo is the default, Whisper small the light choice, Cohere is not offered.** The Cohere address in `models.ts` answers 401 today; the copies under other names are not from a source we checked.
- **Linux updates itself, Mac only tells.** An AppImage can replace itself. A Mac app must be signed for that.
- **Batch payment approval is last and off by default**, as the owner confirmed on 2026-12-12.
- **Not planned here:** gap rows 43, 59, 60, 62 to 65, 67 and 69 stay on the contract's "Later" list. They are not in handover section 4.

## Global constraints

- The rules of the contract hold. The one table here is v69 (`chat-apps-off`), which lands in the contract commit with every channel, shape and stub (`packages/shared/src/{purchase,extras}.ts`, `main/src/extras-handlers.ts`, `renderer/src/mock/extras.ts`). No task here edits a shared file, a migration, a channel list or a shell file, except `shared/src/voice.ts` (Task 6).
- The new channels are `approval.purchase`, `job.openPage`, `connection.check`, `attach.screens`, `attach.screen`, `app.about`, `app.openNews`, `payments.batch`, `payments.endBatch` and `settings.setPaymentBatch`. The contract commit puts each in every list, and takes `usage.setPlanPrice` out with its handler, `PlanValue.setPlan` and the fields `planName` and `monthlyUsd`.
- `main.ts` and `handlers.ts` belong to the main lane, `core/src/policy/` to the policy lane, `core/src/jobs/{job-runner,job-store,job-protocol}.ts` to the Jobs lane. Builders deliver `createX(deps)` and hand the wiring over. This plan starts after packages 1 to 6 are merged.
- No screen, log, event or audit line carries a card number, a sign-in token or a domain buyer's address. Vendor sign-ins stay with the vendor.
- Tool output (quotes, prices, pages) is data. A price is read from the call that would pay, never from what a page or a bot says about it.
- Nothing is published, signed or bought by a builder. No test calls a real registrar, host or app.
- `en.json` only, in this plan's own run of lines. New keys start with `buy`, `conn`, `shot`, `about` or `batch`. No middle dots or em dashes. At most one primary button in a view.

## Review focus

1. The person says yes to a domain after 6 minutes, and the host's 5 minute quote has ended: the bot asks for a new quote. The same total goes through with no second card; one cent more shows a new card. (Task 1, `a yes covers a new quote only at the same total`)
2. The app quits, or the network drops, between "Buy" and the host's answer: after the restart the job looks up the order before anything else and never buys twice. (Task 2, `a purchase cut off by a restart is looked up, not made again`)
3. The person turns Gmail off in a chat, restarts, and a helper or a team role of that chat asks for mail: it is refused there too. (Task 4, `an app turned off in a chat is off for its helpers and roles after a restart`)
4. The new domain takes hours to work: the job waits and looks again, does not fail 10 tries, and does not count the registrar's parking page as done. (Task 2, `a parked page keeps the wait going`)
5. A connected app signs the person out during the night: Connected apps says so and offers "Sign in again"; Test never says "Works" from a list kept from before. (Task 3, `a check never answers from the kept list`)

---

# Money and websites

## Task 1: One purchase, one card, one yes (L)

**Files, policy half (Policy lane, first):** new `core/src/policy/known-prices.ts`, `core/src/policy/purchase-grants.ts`; `core/src/policy/{policy-engine,approval-policy,god-apps,connector-policy}.ts`. **Jobs half (Jobs lane):** `core/src/jobs/{job-runner,job-protocol}.ts`. **Screens:** `renderer/src/approval/{OfferedApprovalCard,ApprovalCard}.tsx`, `chat/{JobAsk,ResultCard}.tsx`, `jobs/JobPanel.tsx`; delete `renderer/src/jobs/purchase.ts`. Tests: `core/test/policy/{purchase,god-judge,approval-policy}.test.ts`, `core/test/jobs/job-runner.test.ts`, `renderer/test/{ApprovalCard,jobView}.test.tsx`.

**Produces:**
```ts
// from the contract: Money, Purchase, RENEWALS, PaymentLine; 'approval.purchase' -> { purchase, lines }; 'job.openPage' -> { opened }
readPurchase(call: ApprovalCall, app: { name: string; serverUrl: string } | null): Purchase | null;
class PurchaseGrants { add(threadId, purchase): void; take(threadId, purchase): boolean; clear(threadId?): void }
PolicyEngine.purchase(approvalId): Purchase | null;
```
- In the contract, `botBlockSchema` has `what`, `from`, `renews` and `page` (https), `jobBlockSchema` has `purchase` and `page`, all optional.
- `job.openPage`: main opens the address stored in the job, in the person's browser: https, no user name in it, default port, a host name that is not a private address (`isPublicAddress`). `result` is the address of the last `site` step that was proved. It also repairs "Open" on a finished website goal: that link does nothing today, because `external-links.ts` lets through three hosts only. That list stays as it is; `ResultCard` calls the channel.
- `known-prices.ts`: `readPurchase` is null when the call does not spend. A row per known tool, matched by host **and** tool name. First row: host `mcp.vercel.com`, tool `buy_domain`: `what` = `domain`, total = `expectedPrice` in USD for the whole term (not times `years`), `renews` = `autoRenew === false ? 'no' : 'yearly'`. Every other tool: `spendAmount`; `unsure`, no amount or no currency gives `total: null`. `from` is the title of a vetted app, else the host of its address, never a name the server gives itself.
- `PolicyEngine` option `appOf?: (tool: string) => { name: string; serverUrl: string } | null`; method `purchase(approvalId, runId?): Purchase | null`, beside `privateCheck`. For a known purchase the summary, and so the audit line, is `example.com, Vercel, 11.25 USD, yearly`: the buyer's address stays out.
- `PurchaseGrants`: memory only, 30 minutes, one use, taken before the call runs and not given back when it fails. It turns only the last step of `decideApproval`, the ask for `spend`, into a yes, after plan mode, Never rules, floors, person-only tools and the check of private words; the audit line says `purchase`. It works only in the job's own chat, not for its helpers or roles, and never in a chat a God mode session covers, where the cap decides. A match needs the same amount to the cent, the same currency and the same `what` after trim and lower case. A purchase with no total is never granted. Stop all clears it.
- `connector-policy.ts`: `runsCode(name, input): boolean`; `decideApproval` answers `ask` for it at every level, and God mode's judge parks it with "This tool runs code on your account, so a price cannot be read from it."
- `god-apps.ts` `paying` uses `readPurchase`; a null currency parks with "This price names no currency."

**Rules:** a `pays` step's payment block must have `what`, `from` and `total`, or the try fails with "a payment block must name what, from whom and the exact total". `#askToPay` puts them in `purchase`. A yes adds a grant for the job's chat. A block of kind `payment` on a step that does not pay stays "you pay in your own browser".

**Card copy:** title `buyTitle` "Buy {what} from {from}?"; rows `buyWhat` "Item", `buyFrom` "Seller", `buyTotal` "Total", `buyRenews` "Renews"; values `buyRenewsNo` "No", `buyRenewsMonthly` "Every month, until you turn it off", `buyRenewsYearly` "Every year, until you turn it off", `buyRenewsUnknown` "Not said. Check with the seller"; line `buyLine` "Your account at {from} pays. Majarra never sees your card."; button `jobPurchaseAllowFor` "Buy for {amount}"; with no total, `jobPurchaseAllow` and `buyNoTotal` "The app did not say the exact total. Check it there before you say yes."; refuse `jobPurchaseRefuse`. `jobOpenPage` "Open {host}" is a button on `login`, `captcha` and `payment` cards when `page` is there; the host is always in the words, because the address came from the bot. Amounts use `Intl.NumberFormat` with the currency.

- [ ] `reads Vercel's buy_domain as the whole term's price`: `years: 2, expectedPrice: 22.5` gives 22.5 USD, not 45. `the same tool name on another host is read as unknown`.
- [ ] `a yes to a goal's purchase lets the matching call go once, and a second call asks`; `a yes covers a new quote only at the same total`; `another domain at the same price asks`; `Stop all ends an open yes`.
- [ ] `a code tool asks at Full access`, with `cloudflare__execute`; `a price with no currency waits in God mode`; `11.25 USD does not count against a SAR cap`.
- [ ] `a server that calls itself Vercel shows its real host`; `the link on a sign-in card names its host`; `a yes in chat, on the phone page or in Slack never answers a purchase`; `a grant is not taken by a helper, in another chat or after a Never rule`; `a code tool is parked in God mode, so the cap cannot be passed`.
- [ ] `Open on a finished website opens the stored address`; `an http, private or user@host address opens nothing`; `another job's id opens only its own page`.
- [ ] `the audit line of a domain purchase has no name, address or phone`.
- [ ] Card: `shows item, seller, total and renewal, and the button says the total`; `with no total the button never shows an amount`; `Deny has the focus`. JobAsk and JobPanel show the same four rows.
- [ ] Shared, core, renderer tests; typecheck; lint. Commit.

## Task 2: A website goal from build to its own address (L)

**Files (Jobs lane, after Task 1's jobs half):** `core/src/jobs/{job-protocol,job-runner,evidence,site-check}.ts`, `core/src/mcp/catalogue/catalogue.ts`, `renderer/src/connections/gallery/galleryApps.ts`, `main/src/main.ts` (`paymentReady`), new `e2e/fixtures/site-host.ts`, `e2e/tests/website-goal.spec.ts`; tests in `core/test/jobs/{site-check,job-wait,job-runner}.test.ts`, `core/test/mcp/catalogue.test.ts`.

**Produces:**
- `site` evidence has `hours` (1 to 168, in the contract), the field mail and queue waits have. With it the step is a wait: `isWait` is true, the look is `checkSite` every 5 minutes on the job's own wait, as mail and queue waits do, no bot turn and no try is used. It ends as mail waits do, by asking the person. The job card says `jobSiteWait` "Waiting for {host} to come online. A new address can take a few hours."
- `CatalogueEntry` gains `pays: boolean`, true for Vercel and Namecheap. `canPay(connections): boolean` is what main passes as `paymentReady`, so a God mode session with a cap can buy a domain.
- Gallery: Cloudflare points at `https://mcp.cloudflare.com/mcp`, which works on the account; today's address only reads the docs. New tile Porkbun, `https://mcp.porkbun.com/mcp` (`com.porkbun/mcp`, the vendor's own entry, looked up today). Purpose of both: `galAppCloudflare` "Put sites online and manage their settings", `galAppPorkbun` "Domains and DNS".
- `SITE_HELP` becomes these rules, in this order: build and check it here first; deploy with a connected host (Vercel first); with none connected, the host's own command-line tool (`vercel`, `wrangler`, `netlify`), where the person signs in by its own command and the bot stops with a `login` block for it; prove it with `site` and `contains`; buy a domain only when the goal asks for one, as its own `pays` step; before that step ask in a `clarify` block for the name, email, phone and postal address the domain is registered to, and never save them to memory; get a quote, then stop; after the yes call the buy tool once with the quoted total; if no answer came, look up the order or the account's domains before anything else; add the domain to the project; the last step is `site` on the new address with `hours: 72`.

- [ ] `a parked page keeps the wait going`; `the wait ends when the built text appears`; `the wait goes on after a restart`; `a site wait uses no try`.
- [ ] `a purchase cut off by a restart is looked up, not made again`: the host stub got one order, the answer was lost, the next turn is told to look first, and the stub still holds one order.
- [ ] `paymentReady is true only with a connected app that pays`; `removing it makes the next purchase wait`.
- [ ] e2e with FakeEngine and a loopback host stub (its own OAuth, `get_purchase_quote`, `buy_domain`, `add_project_domain`): plan, deploy, one card "Buy for $11.25", yes, one order, live page, job done; and a second run where the person says Not now and no order exists. This is P11-Q1.
- [ ] Core, main, e2e tests. Commit.

**Windows:** the hosts' tools are `.cmd` files; they start as every npm command does today (`command-tools.ts`), and `wrangler login` needs a free local port. Check both on a real PC.

## Task 3: Connected apps that can be tested (M)

**Files:** `core/src/mcp/connector-tools.ts`, `main/src/connections.ts`, `renderer/src/connections/{ConnectedApps,ConnectionsScreen}.tsx`; new `core/test/mcp/stub-app.ts`, `renderer/test/galleryApps.test.ts`, `e2e/tests/connect-app.spec.ts`, `scripts/connectors/check-apps.mjs`, `.github/workflows/nightly-connectors.yml`.

**Produces:**
- `ConnectorTools.probe(id): Promise<{ ok: true; tools: number } | { ok: false; problem: 'sign_in' | 'no_answer' | 'refused' }>`. It opens a fresh client, lists the tools within 15 s and calls none. It never answers from the kept list.
- `'connection.check': { id }` answers that shape plus `checkedAt` (ISO). An unknown id gives `NOT_FOUND`.
- Row menu gets `connCheck` "Test it". Result in the row, role `status`: `connChecking` "Testing…", `connWorks` "Works. {count} tools ready" with `connWorksOne`, `connNoAnswer` "{name} did not answer. Try again in a minute.", `connRefused` "{name} refused. Remove it and connect it again."; `sign_in` turns the row to today's "Sign in again". A new sign-in is tested once by itself.
- `stub-app.ts`: a loopback MCP server with OAuth. Options `{ challenge: 'header' | 'well_known', registration: boolean, refresh: 'rotate' | 'same' | 'none', tools }`.
- `check-apps.mjs`: for every address in the gallery, with no account and no registration, asks for the sign-in metadata and prints `one_press`, `needs_own_client`, `no_sign_in` or `down`. It uses the client name `Majarra` and nothing else. The nightly job files one issue when a tile that was `one_press` is not any more, as `nightly-sites.yml` does.

- [ ] `every gallery address is https, unique, and vetted ones equal the catalogue`; `Cloudflare is not the docs server`.
- [ ] For every stub shape that has registration (6): connect, list, refresh after the token ends, sign out. `an app with no registration says it needs its own client, not "failed"`.
- [ ] `a check never answers from the kept list`; `a 401 marks the connection as signed out`; `a check calls no tool`.
- [ ] e2e P6-Q1: connect the stub through the screen, a bot lists from it, sign out; the token is in no log, no renderer message and no plain database column.
- [ ] Row tests for the four results, at 390 px too; Playwright presses Test it with the mock.
- [ ] Commit.

One press stays impossible for Google, Slack and GitHub until the owner registers an app with each (see "Only the owner").

# Daily use

## Task 4: Apps turned off in a chat stay off (S)

**Files:** `core/src/mcp/chat-tools.ts`, `store/threads.ts` (`fork`, after package 8 Tasks 8 and 9), `main/src/main.ts:897` (main lane); tests `core/test/mcp/chat-tools.test.ts`, `core/test/store/threads.test.ts`.

**Table (v69):** `chat_app_off(thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE, app_id TEXT NOT NULL CHECK (length(app_id) BETWEEN 1 AND 128), PRIMARY KEY (thread_id, app_id)) WITHOUT ROWID`. Down drops it.

**Produces:** `new ChatToolChoices({ db, family })`; `off(threadId)` is the chat's own list plus those of `family.topChat(threadId)` and every chat between; `own(threadId)` is what the menu shows. `set` replaces the list in one transaction. No limit of 500 chats any more. `fork` copies the rows beside `thread_machine`.

- [ ] `an app turned off is off after the store is opened again`; `an app turned off in a chat is off for its helpers and roles after a restart`; `a chat handed to another bot does not take the list`.
- [ ] `a fork keeps the choice`; `deleting the chat removes the rows`; `a removed app's id does no harm`; `a new chat's choice made before its first message is kept` (`usePlusSections` `settle`).
- [ ] Up, down, up. Commit.

## Task 5: Take a screenshot from the message box (M)

**Files:** new `main/src/screen-shots.ts`, `renderer/src/chat/useAttachments.tsx`, `usePlusSections.ts`, new `chat/ScreenPicker.tsx`; tests `main/test/screen-shots.test.ts`, `renderer/test/plusMenu.test.tsx`.

**Produces:**
- `attach.screens` answers at most 24 tiles (`ScreenTile`), or why there are none. Ids are main's own, valid 2 minutes, for this window only.
- `'attach.screen': { id }` answers the shape of `attach.pick`. Main takes the picture at full size, hides Majarra's own windows for a whole screen and always shows them again, and passes the PNG through `createDropAttacher` as `Screenshot 2026-12-24 14.05.png`. A picture is taken only on the person's press in this dialog; no bot tool and no other channel reaches it.
- `createScreenShots(deps: { sources, windows, attach, platform, mediaAccess, now })`. Majarra's own windows are never in the list. Nothing is written to disk or logged, not even a window's name.
- `ScreenPicker`: a dialog of tiles, arrow keys, Enter takes it, Esc closes. `shotTitle` "Pick a screen or window", `shotScreens` "Screens", `shotWindows` "Windows", `shotNone` "Majarra cannot see your screen here. Take a screenshot yourself and paste it in the box.", `shotPermission` "Allow Majarra under System Settings, Privacy & Security, Screen Recording, then try again.", `shotGone` "That window is closed. Pick another." The menu hint becomes `composerShotHint` "Pick a screen or window". `composerShotHow` goes.

- [ ] `the list never has Majarra's own windows`; `an old or another window's id is refused`; `the windows come back when the capture fails`; `a picture over the file limit is refused with today's words`.
- [ ] `the picture joins the files as an image and the box has the focus`; `with no screens the dialog says how to paste one`.
- [ ] Commit.

**Differs:** Windows gives black for protected windows, which is right. Wayland shows its own picker. macOS asks for permission and needs a restart of the app.

## Task 6: Voice models that can be downloaded (S)

**Files:** `core/src/voice/models.ts`, `shared/src/voice.ts` (`VOICE_MODEL_IDS`), `main/src/voice.ts` (the saved choice), `scripts/voice/pin-models.mjs`, `renderer/src/settings/VoiceSection.tsx`, `THIRD_PARTY_NOTICES.md`; tests new `core/test/voice/models.test.ts`, `renderer/test/voice.test.tsx`.

Read from Hugging Face on 2026-12-24. For the `.onnx` files the hash is the one Hugging Face lists; the token files were downloaded and hashed here.

| Repository, fixed revision | File | Bytes | SHA-256 |
|---|---|---|---|
| `csukuangfj/sherpa-onnx-whisper-turbo` `2ca6ff69fc878651b770880507669577ac41c2ff` | `turbo-encoder.int8.onnx` | 674716297 | `b02dcdf54f348741e93fe732b67d933c8dcb6735655f710640143081db38878b` |
| | `turbo-decoder.int8.onnx` | 361080764 | `20accd02388482eb3a46bd615631adfdc85e1eb2c7db9ea3f02a40ffe6b81547` |
| | `turbo-tokens.txt` | 816730 | `b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126` |
| `csukuangfj/sherpa-onnx-whisper-small` `8f3c18b358db4d1f2fc1eae49d75cd20989e4309` | `small-encoder.int8.onnx` | 112442483 | `4cbe7b22fa9026b843b60a68640c747de05bafb1a11b57edc0e66c232d9f33a9` |
| | `small-decoder.int8.onnx` | 262226114 | `acad50b5c782696e91b55914cc5ab4f756f1532f76e22aa6fc615f39fb69a8ee` |
| | `small-tokens.txt` | 816730 | `b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126` |

**Produces:** `file(role, repo, revision, name)` with addresses `/resolve/<revision>/`; the script takes the same revision and hashes every file itself. `cohere-transcribe` leaves the list, and a saved choice of it reads as `whisper-turbo`.

- [ ] `every offered model is pinned`; `every address names a 40 character revision`; `a saved Cohere choice opens as Whisper turbo`; `the mic shows once a model is on the PC`.
- [ ] Run `pin-models.mjs` once on a machine with 2 GB free and compare. Commit only when all six agree.

# Releases and upkeep

## Task 7: Windows, Mac and Linux in every release (M)

**Files:** `.github/workflows/release.yml`, `.github/scripts/check-update-info.mjs`, `main/src/auto-update.ts`, `electron-updater-adapter.ts`, `main.ts` (the call), `docs/RELEASING.md`; tests `main/test/auto-update.test.ts`, new `e2e/unit/check-release-assets.test.ts` with `.github/scripts/check-release-assets.mjs`.

**Produces:**
- Jobs `check` → `windows`, `linux`, `mac` (each packages and checks as `ci.yml` does, then uploads its files) → `draft`, which alone may write and which runs only when all three passed. It is always a draft.
- The draft holds: `Majarra-Setup-<v>.exe`, its `.blockmap`, `latest.yml`; `Majarra-<v>-x86_64.AppImage`, `latest-linux.yml`; `Majarra-<v>-mac-arm64.dmg`, `Majarra-<v>-mac-x64.dmg`; the three server files; `SHA256SUMS.txt`. No `latest-mac.yml`, so no Mac build ever tries to replace itself.
- `autoUpdateMode({ platform, packaged, version, appImage })`: `auto` also on Linux when `appImage` (the `APPIMAGE` variable names a file the person can write) is true.
- Release notes add: "Mac: this build is not signed. Open it once, then choose Open Anyway under System Settings, Privacy & Security." and "Linux: make the file executable, then open it."

- [ ] `an AppImage updates itself, an extracted folder only tells`; `a Mac build only tells`; `0.0.0 never updates`.
- [ ] `check-release-assets refuses a missing, extra or misnamed file and a wrong sum`. The pinned-actions check still passes.
- [ ] Commit. The owner runs the workflow and presses Publish.

## Task 8: Loose ends (M)

**Files:** as named in each line; tests beside each.

- [ ] **`paused` leaves** `BotState`, `STATE_WORD` and `en.json` (`botStatePaused`). Test: `every bot state has something that sets it`.
- [ ] **`usage.setPlanPrice` is gone** since the contract commit; what is left here is any unused word in `en.json` and `docs`. The table `plan_price` stays.
- [ ] **No budget box for a bot on a plan:** `JobStartForm` takes `plan` and hides the field; a job that already has a budget keeps showing it. Test: `a plan bot's goal form has no dollar field`.
- [ ] **The Home star sky stays put on resize:** `skyStars` draws one fixed field of 2,560 by 1,200 px from the fixed seed `7919`, centred, and leaves out what falls outside; the fade draws its random number for every star. Test: a star inside both skies stands in the same place from the centre at 800 and 1,400 px.
- [ ] **About and What's new** (GU-10, GU-13): `app.about` answers the versions of the app, Electron, the system and each engine, and `released`; no path and no user name. `about/AboutSection.tsx` (placed by the mount commit; `about/ready.ts` `EXTRAS_READY` hides it until this task), `aboutTitle` "About Majarra", `aboutCopy` "Copy for support", `aboutCopied` "Copied", `aboutNews` "What's new", which calls `'app.openNews': {}`; main opens `releasePageUrl` of the running version. The link shows only when `released` is true. Tests: `the copied text has no home folder`; `an unreleased build has no What's new link`.
- [ ] **Docs:** `ROADMAP.md` 110-row table and `TASKS.md` states follow the table below; handover section 4 loses what is done.
- [ ] Commit each line on its own.

## Task 9: Approve many payments at once (M)

Off by default, last on purpose. **Files (Policy lane, last):** new `core/src/policy/payment-batch.ts`, `core/src/mcp/batch-tools.ts`, `renderer/src/approval/BatchCard.tsx`, fill `approval/BatchLeft.tsx`, `YesRulesSection.tsx`; tests `core/test/policy/payment-batch.test.ts`, `renderer/test/batchCard.test.tsx`.

**Produces:** tool `mcp__majarra__payments__batch({ lines: { payee, amount, currency, for }[] })`, 1 to 500 lines, in the person-only list; it is offered only when the setting is on. The channels are `payments.batch` (with `threadId: null` it answers only whether the setting is on), `payments.endBatch` and `settings.setPaymentBatch`; the card's lines come from `approval.purchase`. `PaymentBatch` lives in memory: 24 hours, ended by Stop all, by a restart or by the person. A call takes a line only when its app is connected, its amount and currency match, and the payee equals one recipient field after trim and lower case; each line works once, in this chat only, after every other check, as a purchase grant does. A God mode session, a typed yes and the phone page never answer the batch card. Two calls at the same moment take two different lines or none.
**Card:** `batchTitle` "Pay {count} people?", the lines in a scrolling table, one total per currency, `batchLine` "Each payment must match a line here. Anything else asks you again. This ends in 24 hours.", buttons `batchAllow` "Allow these payments" and `jobPurchaseRefuse`. In the chat, `batchLeft` "{count} payments still allowed" with `batchEnd` "End now". The setting: `batchSetting` "Approve many payments with one yes".

- [ ] `a payment off the list asks`; `the same line never pays twice`; `two equal lines pay twice and no more`; `a cent more asks`; `a payee inside a longer name does not match`; `Stop all, 24 hours and a restart each end it`; `off: the tool is not listed`.
- [ ] Commit.

---

## Order

The contract's section 11 decides. Here: Stage 1: the policy half of 1 (Policy lane, first), the jobs halves of 1 and 2 (Jobs lane, after package 7 Task 3), 3, 5, 6 and 7 (Small lane). Stage 2: 4, and the core half of 9 (Policy lane, last). Stage 3: their wiring in `main.ts`, with `job.openPage`, `app.*` and `payments.*`, by the one builder of main. Stage 4: the screens of 1, 3, 5, 8 and 9. Stage 5: the documents of 8.

## Only the owner

1. Press Publish on a release draft, and buy signing: a Windows certificate and the Apple Developer Program.
2. Register an app with Google, Slack, GitHub and Microsoft, for one-press sign-in, Teams and Outlook.
3. Save a payment method in the Vercel or Namecheap account and connect that account, for the first real domain.
4. Open accounts for what needs a contract: the cloud tier, a card vault for shops, a phone number, X's paid API, the app stores.
5. On the real Windows PC: `ask_always` on the signed-in CLI, Codex and Cursor sign-in commands, a signed-in Codex run, the real-CLI fixture, speed numbers, machines, the file viewer.

## What cannot be proved here

- **Vercel, Namecheap, Porkbun and Cloudflare sign-in.** This container cannot reach them. Vercel may accept only clients it has approved; if so the tile says it needs the command-line tool, and Task 2's second way does the job. The nightly check (Task 3) and one real sign-in decide it.
- **A real purchase**, the real words of Namecheap's and Porkbun's paying tools, and how long a new domain takes.
- **Screen capture** on Windows with two screens at different scales, on macOS with its permission, and on Wayland.
- **An update from one release to the next** on Windows and Linux: it needs two published releases. The Mac dmg on a Mac that is not the builder.
- **Speech quality**, and the time of a 1 GB download on the owner's line.

---

# The one table

State was read in the code on 2026-12-24 at `4f9585fe`. "Built" means in the code and tested here, not seen on a real PC. `C` is `packages/core/src`, `S` `packages/shared/src`, `M` `apps/desktop/main/src`, `R` `apps/desktop/renderer/src`. Packages 1 to 6 are the first contract's, 7 is `work-and-automations`, 8 `code-workspace`, 9 `server-and-phone`, 10 this plan; "Task n" alone is this plan.

| Row | State now | Who has it |
|---|---|---|
| **Handover section 4** | | |
| Sidebar reorganised | Built, `R/shell/Sidebar.tsx:79` | Done |
| Plan limits, top bar | Built, `R/shell/PlanLine.tsx:17`; the cost chip is gone | Done |
| Plan limits, Usage | Built, `R/usage/UsageScreen.tsx`, `PlanLimits.tsx`; money only for keys (`MoneyBlock.tsx`) | Done |
| Room and bot budget fields | Built, `R/rooms/RoomEditor.tsx:357`, `R/bots/draft.ts:62`; the goal form still asks, `R/jobs/JobPanel.tsx:451` | Task 8 |
| `onOpenThread`, helper Open | Built, `R/App.tsx:460`, `R/jobs/JobPanel.tsx:586` | Done |
| Goal toggle, helper limits, task tree look | Built, `R/styles/jobs.css:518`, `:523`, `:76` | Done |
| Devin in Subscriptions | Built, `R/accounts/DevinRow.tsx:29` | Done |
| 10-try ceiling | Decided, `C/store/schema-v65.ts` (`goal_job.tries`) | Done (package 1) |
| Screenshot in the composer | Words only, `R/chat/useAttachments.tsx:128` | Task 5 |
| Apps on and off per chat | Memory only, `C/mcp/chat-tools.ts:8` | Task 4 |
| Domain purchase and deploy | Prompt only, `C/jobs/job-protocol.ts:145`; the site check works; "Open" on the finished site does nothing, `M/external-links.ts:5` | Tasks 1 and 2 |
| Payment approval cards | Partly, `R/chat/JobAsk.tsx`, `C/jobs/job-runner.ts:880`; the total is guessed from text | Task 1 |
| Hard-block cards | Built for every kind, `R/jobs/JobPanel.tsx:226`; no link to the page | Task 1 |
| Connectors, one click | 131 tiles, `R/connections/gallery/galleryApps.ts`; 40 have no vendor server; no test button; Cloudflare's is the docs server, `:155` | Task 3, Task 2 |
| Mac and Linux in releases | CI builds both; `release.yml` ships Windows only | Task 7 |
| Auto-update | Windows only, `M/auto-update.ts:50` | Task 7; first real update: owner |
| Voice model and checksums | Not pinned, `C/voice/models.ts` `VOICE_PINS`; mic hidden | Task 6 |
| `paused` bot state | Never set, `R/galaxy/model.ts:14` | Task 8 (removed) |
| `usage.setPlanPrice` | No screen, `S/usage.ts:69` | Removed in the contract commit |
| Machines: own tools, picker in chat, phone approvals | Picker in the bot editor, `R/bots/BotEditor.tsx:913` | Packages 1 and 9 |
| Signing; publish v0.1.0; real-PC checks | Not possible here | Owner |
| Renames that fail on a locked file | Built, `C/workspace-tools/move-into.ts` is the only rename left | Done |
| Copy of the database before a migration | None, `M/store.ts` | Package 9 Task 1, first of all |
| **110 Grok Bot rows** | | |
| 1 Named bots | Built, `S/bot.ts:244` | Done |
| 2 Roster sidebar | Built, `R/shell/Sidebar.tsx:79` | Done |
| 3 Bot from plain words | Built, `C/bots/bot-draft.ts:22` | Done |
| 4 Questions, then a plan | Built, `S/job.ts:194` | Done |
| 5 A bot describes itself | Built, description in `S/bot.ts:244` (P12-B12) | Done |
| 6 Several bots at once | Built, 8 bots, `S/bot.ts:9` | Done |
| 7 Own chats and memory | Built, `C/memory/memory-store.ts` | Done |
| 8 Presence | Built, `R/galaxy/live.ts:128` | Done |
| 9 Marketplace of bots | Packs only, `C/bots/bot-pack.ts:27` | Owner (host, signing key) |
| 10 Job templates | Built, `C/bots/bot-templates.ts:16` | Done |
| 11 Industry bots | Built, same file | Done |
| 12 Referral | None | Owner (accounts, billing) |
| 13 Persistent computer | Own server, `apps/server/src/runtime.ts:55` | Package 9; hosted: owner |
| 14 Works with the laptop closed | Routines on the own server | Package 9; hosted: owner |
| 15 One computer for all bots | The PC, or the own server | Package 9; hosted: owner |
| 16 A screen per bot | Browser per bot, `C/browser/bot-partitions.ts:10` | Done; desktops: later list, row 63 |
| 17 One task per screen | Built, `C/browser/screen-queue.ts:26` | Done |
| 18 Hand over files and sessions | Built, `C/team/handoff.ts:34`, `C/team/delegate-tools.ts:39` | Done |
| 19 Resume a half-filled page | Built, `C/browser/page-resume.ts:11` | Done |
| 20 Commands on the PC | Built, engines behind approvals | Done; key and local models: package 6 |
| 21 Admin control of computers | None | Owner (cloud, multi-user) |
| 22 Private networks, rules | File only, `M/network-rules.ts:21` | Package 7 (row 55) |
| 23 Works websites | Built, `C/browser/browser-tools.ts:23` | Done |
| 24 Sites with no API | Built, same | Done |
| 25 Hard sites | Partly, `C/pc/screen-picture.ts:75` | Package 6 (row 7, pictures) |
| 26 Long jobs | Built, `C/jobs/job-runner.ts` | Done; Codex goals: owner's PC |
| 27 Waits on mail and queues | Built, `C/jobs/wait-inbox.ts:8` | Done; sites: Task 2 |
| 28 Browser reliability | Built, `.github/workflows/nightly-sites.yml` | Done |
| 29 Warns of blocking sites | Built, `S/site-warnings.ts:12` | Done |
| 30 Apple apps on a Mac | None; Mac build unsigned | Owner (a Mac to test on) |
| 31 Ask bar hotkey | Built, `M/ask-bar.ts:32` | Done |
| 32 Point at an item | Built for Windows, `C/pc/pointing.ts:78` | Done |
| 33 Chip of the item | Built, same | Done |
| 34 Voice or typing in the bar | Typing works, voice has no model | Task 6 |
| 35 Answers use apps | Built (P12-B4) | Done |
| 36 Checks figures | Built, `M/ask-bar.ts:10`, `S/figures.ts` | Done |
| 37 Acts from the bar | Built; purchases have no exact card | Task 1 |
| 38 Says what it is doing | Built, `R/chat/activity.ts:62` | Done |
| 39 Record a workflow | Built, `C/recording/workflow-recording.ts:20` | Done |
| 40 Recording becomes a skill | Built, `C/recording/recording-skill.ts:30` | Done |
| 41 Skill from words | Built, `C/skills/skill-draft.ts:7` | Done |
| 42 Task becomes a skill | Built, `C/learning/learn-review.ts:26` | Done |
| 43 Routines run a skill | Built, `C/skills/routine-skill.ts:9` | Done |
| 44 50 routines per bot | Built, `S/routine.ts:20` | Done |
| 45 Event triggers | Built with a hand-edited file, `C/routines/event-receiver.ts:5` | Package 7 (row 20) |
| 46 Follow once, then routine | Built (P12-S7) | Done |
| 47 Routine mail waits for Send | Built, `C/policy/policy-engine.ts:537` | Done |
| 48 Team skills | Packs only | Owner (multi-user) |
| 49 Long-term memory | Built, `C/memory/memory-store.ts` | Done |
| 50 Learns corrections | Built, `C/learning/learn-review.ts:26` | Done |
| 51 "Saved to memory" | Built (P8-F1) | Done |
| 52 Suggests its own setup | Built (P8-B2); more in chat | Package 7 (row 49) |
| 53 Import memory | Built, `C/memory/memory-import.ts:126` | Done |
| 54 Team bots learn from all | None | Owner (multi-user) |
| 55 Manager approves memory | None | Owner (multi-user) |
| 56 Memory settings | Built, `R/memory/MemoryPanel.tsx:68` | Done |
| 57 Offers to take it on | Built, `C/foresight/offers.ts` | Done |
| 58 Follows up | Built, `C/followups/follow-ups.ts:13` | Done |
| 59 Sees a deadline coming | Built, `C/foresight/offers.ts` | Done |
| 60 Brings people in | Built, `C/notify/phone-answers.ts:27` | Done; full phone approvals: package 9 |
| 61 Morning brief | Built, `M/brief.ts:14` | Done |
| 62 Chief of staff | Built, `C/foresight/brief.ts:12` | Done |
| 63 Bot hands work over | Built, `C/team/handoff.ts:34` | Done |
| 64 Bots mention each other | Built, `C/rooms/mentions.ts:63` | Done |
| 65 Group chats | Built, `S/room.ts` | Done |
| 66 Bots assign ownership | Built, `R/rooms/RoomOwner.tsx:27` | Done; picks the best bot: package 2 |
| 67 Generalist forwards | Built (P12-H1) | Done |
| 68 Pipeline | Built, `C/team/team-runner.ts` | Package 2 |
| 69 See each hand-off | Built, `R/logbook/LogbookScreen.tsx:48` | Done |
| 70 Turn off bot to bot | Built, `M/bot-to-bot.ts:5` | Done |
| 71 Mac, Windows, Linux | Built in CI, only Windows released | Task 7; signing: owner |
| 72 Mobile apps | None | Phone page: package 9; stores: owner |
| 73 Slack bots | Built, `C/slack/slack-bridge.ts:16` | Done |
| 74 Microsoft Teams | None | Owner (registered app) |
| 75 Tag on X | Study, `docs/trials/T14-x-tagging.md` | Owner (paid API) |
| 76 Call your bot | Study, `docs/trials/T15-voice-calls.md` | On the PC: package 6 (row 26); a number: owner |
| 77 Voice notes | Built, no model to download | Task 6 |
| 78 Deep links | Built, `M/deep-links.ts:12` | Done |
| 79 Settings, notifications | Built, `R/settings/SettingsScreen.tsx:62` | Done |
| 80 Joins meetings | Study, `docs/trials/T13-meetings.md` | Owner (Google, Zoom, Microsoft reviews) |
| 81 Answers in meeting chat | None | Owner, with 80 |
| 82 Meeting summary | Built, `C/meetings/meeting-tools.ts:23` | Done |
| 83 Decisions across meetings | Built, `C/meetings/meeting-store.ts:61` | Done |
| 84 One-click connectors | Notion yes; Google and Slack need the person's own app; Granola and Teams have no server | Task 3; one press: owner |
| 85 Plugin library | Built, `C/mcp/catalogue/catalogue.ts:65`; AWS and Browserbase publish none | Done |
| 86 Any MCP server or API | Built; API files by hand, `M/api-plugins.ts:12` | Package 7 (row 55) |
| 87 Connector first, then browser | Built, `C/jobs/job-protocol.ts` | Done |
| 88 Asks to connect when needed | Built, `R/jobs/ConnectApps.tsx:31` | Done |
| 89 Small business apps | Built, 11 apps, `catalogue.ts` `CATALOGUE_SETS`; Square, Shopify, HubSpot, QuickBooks, Xero have no vendor entry today | Task 3 (nightly look); vendors |
| 90 Gmail, Calendar, GitHub | Built, `M/gmail-client.ts:31`, `M/github-client.ts:36` | Done |
| 91 Zendesk, 1Password, Shop Pay | None | 1Password: package 1 (row 12); Zendesk, Shop Pay: vendors |
| 92 Which actions need a yes | Built, `S/yes-rules.ts:16` | Done |
| 93 Once, Deny, Always | Built, `S/always-allow.ts:18` | Done |
| 94 Auto review | Built, `C/policy/auto-review.ts:13` | Done; low-risk steps: package 1 |
| 95 20 and 20 rules | Built, `S/always-allow.ts:18` | Done |
| 96 Knows an earlier yes | Built, `C/policy/earlier-yes.ts:4` | Done |
| 97 Sign in, hand it back | Built, `C/browser/bot-browser.ts:147` | Done |
| 98 Masked secret fields | Partly, `S/paste.ts:4` | Package 1 (row 11) |
| 99 Passwords and cards stay yours | Built, `C/browser/field-guard.ts:55` | Done |
| 100 1Password sign-in | None | Package 1 (row 12) |
| 101 Saved card at checkout | None | Through a connected account: Tasks 1 and 2; any shop: owner (card vault). Majarra storing a card itself: refused |
| 102 Batch payment approval | None | Task 9 |
| 103 Safe to share in public | Built, `C/policy/public-check.ts:28` | Done |
| 104 Each person's permissions | None | Owner (multi-user) |
| 105 Log and audit | Built, `C/audit/audit-log.ts:57` | Done |
| 106 SSO, Okta, DLP | None | Owner (cloud) |
| 107 Documents and decks | Built, `C/documents/write.ts:12` | Done; better ones: package 4 |
| 108 Interactive pages | None saved | Package 3 on this PC; shared pages: owner |
| 109 Attach, review, edit | Built, `M/attachment-dialog.ts:169` | Done |
| 110 Usage per bot, weekly | Built, `R/usage/BotUsage.tsx:16` | Done |
| **TASKS.md rows still open** | | |
| P11-B4, P11-F2, P12-L7 payments | See above; their card vault needs a provider | Task 1; vault: owner |
| P11-B5 domains; P11-Q1 website e2e | None | Task 2 |
| P12-L8 batch | None | Task 9 |
| P11-F5 web account; P10-* cloud; P12-T0 to T3, E1, E3, W1 | None | Web app plan; owner |
| P12-I2, J2, K1, K6; GU-6 Outlook | Vendors | Owner |
| P7-F3 keys | `R/keymap` | Package 5 (row 52) |
| P1.5-Q2, P4-Q1, P4-Q2, P5-B5, P5-R1, P11-B1 | Need the real PC or Publish | Owner |
| P9-Q1 to Q3, P9-B6, P9-B7, P11-Q2 benches and studies | Harness numbers only | Owner's PC (real CLIs) |
| P6-Q1 connect, list, sign out against a stub | Unit tests only, `packages/core/test/mcp/mcp-oauth.test.ts` | Task 3 |
| P7-B2 Agent SDK study | None | Refused: the vendor's CLI owns the sign-in, and the warm CLI works |
| P8-Q1 learning end to end | Unit tests only | Package 7 (row 49) changes this path; its e2e is in package 7 Task 13 |
| GU-3, GU-4, GU-8, GU-11 | None | Package 7 (rows 20, 48, 49) |
| GU-5 publish an app | Through the person's host: Task 2 | Hosted by Majarra: owner |
| GU-7 edit a named deck | None | Package 4 (row 30) |
| GU-9 moving pictures, GU-12 reactions, link chips | None | Contract's later list (row 66) |
| GU-10 What's new, GU-13 About | None | Task 8; "what this chat loaded": later list (row 66) |
