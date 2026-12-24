import { ACCOUNT_KEY_ENGINES, ACCOUNT_LOCAL_ENGINES, ACCOUNT_SIGN_IN_KINDS, type AccountKind } from '../bridge';
import type { MessageKey } from '../i18n';

export const KIND_WORDS: Readonly<Record<AccountKind, MessageKey>> = {
  claude_plan: 'accKindClaudePlan',
  codex_plan: 'accKindCodexPlan',
  copilot: 'accKindCopilot',
  devin: 'accKindDevin',
  api_key: 'accKindApiKey',
  local: 'accKindLocal',
  google_plan: 'accKindGooglePlan',
  grok_plan: 'accKindGrokPlan',
  cursor_plan: 'accKindCursorPlan',
};

/** The engine an added account of this kind runs on, before the person picks one. */
export const KIND_ENGINE: Readonly<Record<AccountKind, string>> = {
  claude_plan: 'claude',
  codex_plan: 'codex',
  copilot: 'copilot',
  devin: 'devin',
  api_key: ACCOUNT_KEY_ENGINES[0],
  local: ACCOUNT_LOCAL_ENGINES[0],
  google_plan: 'antigravity',
  grok_plan: 'grok',
  cursor_plan: 'cursor',
};

export const SIGN_IN_KINDS: readonly AccountKind[] = ACCOUNT_SIGN_IN_KINDS;
/** Money only where a run is paid by the token: a model API key. Every plan is measured in its own limits. */
export const USD_CAP_KINDS: readonly AccountKind[] = ['api_key'];
export const TOKEN_CAP_KINDS: readonly AccountKind[] = ['copilot', 'devin', 'local', 'google_plan', 'grok_plan', 'cursor_plan'];

/** What each subscription's terms allow, as its policy row in main says (none: no limit to show). */
export const TERMS_NOTE: Readonly<Partial<Record<AccountKind, MessageKey>>> = {
  codex_plan: 'subsTermsChatOnly',
  copilot: 'subsTermsChatOnly',
  devin: 'subsTermsChatOnly',
  google_plan: 'subsTermsAntigravity',
  grok_plan: 'subsTermsChatOnly',
  cursor_plan: 'subsTermsCursor',
};

/** Says something to the person in the section's one notice line. */
export type Say = (key: MessageKey, values?: Record<string, string>, problem?: boolean) => void;
