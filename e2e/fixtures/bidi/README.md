# AC7 bidi corpus (P1-Q0)

43 mixed Gulf Arabic / English lines for testing right-to-left rendering: URLs, Windows paths, code, numbers, @mentions, emoji and punctuation at line ends.

- `cases.json`: the corpus. Each case has `text`, the expected `baseDirection` and the `isolates` (start/end UTF-16 offsets, direction and kind) a correct renderer wraps in `<bdi>` or `dir` isolates.
  Cases `number-signed-decimal`, `english-name-bold`, `url-between-english` and `arabic-trailing-harakat` come from Reviewer's #14 review (fixed in #15).
- `schema.json`: JSON Schema for `cases.json`.
- `index.ts`: `loadBidiCorpus()` returns the validated, typed corpus. Frontend's P1-F1a render test uses it.

Rule: the base direction is the direction of the first strong character outside the isolates; with no strong character it falls back to `rtl`. Every strong letter of the opposite direction sits inside an isolate. Sentence punctuation stays outside the isolates.

Checked by `pnpm --filter @majarra/e2e test` (`unit/bidi-corpus.test.ts`).
