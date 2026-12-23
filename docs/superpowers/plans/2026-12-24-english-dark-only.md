# English only, dark only: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Majarra has one language (English, left to right) and one theme (dark), with no switch, setting or dead code for either.

**Architecture:** Delete the locale as a concept instead of pinning it to `en`: no `Locale` type, no locale parameter, no provider, no IPC channel. English copy stays in one catalogue (`en.json`) read through `useT()`. Dark tokens move to plain `:root`.

**Tech Stack:** TypeScript, zod, React, Electron, node:sqlite, vitest, Playwright.

**Spec:** `handover.md` section 2, items 1 and 2.

## Global Constraints

- English only, left to right. Keep the product name Majarra (Latin letters everywhere, `APP_TITLE = 'Majarra'`).
- Dark theme only: no `data-theme`, no theme storage key, no light tokens.
- Never edit an existing migration (`schema-v1` to `schema-v57`). New one: `schema-v58.ts`, no gap.
- **Safety recognition keeps its Arabic patterns.** Bots still visit Arabic pages and Arabic Windows apps, so these are not UI and stay, with their tests: `browser/field-guard.ts`, `pc/pc-control.ts`, `pc/screen-picture.ts`, `policy/god-mode.ts` (pay and buy words), `policy/public-check.ts`, `learning/learn-review.ts`, `memory/memory-import.ts` (instruction detection), `mcp/tool-output-store.ts` (error marks). Also kept: Arabic number and unit reading in `shared/figures.ts` and `askbar/figures.ts` (checks figures on a page), and word matching in `memory/memory-store.ts` (existing facts are indexed that way).
- A test that only covers Arabic or light is deleted; a test that ran in Arabic but covers behaviour is kept and moved to English. Never skip a test.

## Contract

| Thing | After |
|---|---|
| `i18n/index.tsx` | exports only `MessageKey = keyof typeof en`, `translate(key: MessageKey): string`, `useT(): (key: MessageKey) => string` (stable identity) and `APP_LANG = 'en'` for `Intl` calls |
| `i18n/plural.ts` | `pluralKey(n: number, keys: { one?: MessageKey; other: MessageKey }): MessageKey` |
| Removed from renderer | `Locale`, `LOCALE_DIR`, `I18nProvider`, `LocaleRoot`, `useLocale`, `useSetLocale`, `LanguageSwitch.tsx`, `i18n/locales.ts`, `ar.json`, `theme.ts`, `messages/bidi.ts` |
| Removed from shared | `LOCALES`, `localeSchema`, `Locale`, `LocaleResponse`, channels `settings.getLocale` and `settings.setLocale` |
| `main/src/locale.ts` | becomes `main/src/settings-file.ts`: `SETTINGS_FILE_NAME`, `readSettingsFile`, `writeSettingsKey` |
| `BOT_TONES` | `['brief']`; `schema-v58` sets `bots.tone` to NULL where it is `fusha` or `khaleeji` |
| Bot packs | a pack file with an old tone still imports, with tone null |
| `GOD_MODE_PHRASES` | becomes `GOD_MODE_PHRASE = 'I take the risk'` |
| Voice setting | `language` removed; a stored setting that still has it must load; Cohere Transcribe is told `'en'` |
| Starter team | `name`, `rolePrompt`, `description` are plain strings |
| Fonts | `@fontsource/ibm-plex-sans` (Latin) replaces `@fontsource/ibm-plex-sans-arabic` |

## Review Focus

- A profile whose `settings.json` still says `"locale": "ar"`: the app opens in English and keeps the other keys.
- A saved `majarra.theme = light`: the app is dark.
- A database with bots toned `fusha` or `khaleeji`: they load, with the default tone.
- A saved voice setting with `language: "ar"`: voice stays on with the chosen model.
- Bots, chats and files the person named in Arabic still show and can still be found.

## Tasks

- [ ] **1. Shared and core.** Contract rows above; parser, drafts and prompts read and write English only. Tests: migration v58 (`tone` becomes null, `brief` survives), old bot pack tone, old voice setting. Run `npx vitest run` in both packages.
- [ ] **2. Main and server.** Every `{ ar, en }` table becomes one set of words; `locale` options disappear; installer text is English. Tests: old `settings.json` keeps its other keys. Run vitest in `apps/desktop/main` and `apps/server`.
- [ ] **3. Renderer source.** Contract rows above; keys used only by Arabic, the language switch, the theme switch or extra plural forms leave `en.json`. Sample data in `mockBridge.ts` and `sampleLog.ts` is English.
- [ ] **4. Renderer styles.** No `[data-theme]`, `[dir]`, `:dir()`, `:lang()`; fonts swapped; `index.html` is `lang="en" dir="ltr"`, title Majarra.
- [ ] **5. Renderer tests and smoke.** Move to English and dark, delete what only covered Arabic or light.
- [ ] **6. E2E, site, docs, skills.** Four baselines leave (`shell-ar-*`, `shell-en-light-*`); the landing page is English at `/`; `docs/ARABIC.md` and `.claude/skills/ux-araby` go; `CLAUDE.md`, `docs/STYLE.md`, `docs/BRAND.md` and `ci.yml` comments follow.
- [ ] **7. Verify.** Typecheck, lint, all unit tests, renderer smoke, Electron e2e under xvfb, and a repo scan where every remaining Arabic letter is on the safety list above.
