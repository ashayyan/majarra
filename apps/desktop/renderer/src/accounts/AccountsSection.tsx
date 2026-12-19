import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type FormEvent } from 'react';
import {
  ACCOUNT_KEY_ENGINES,
  ACCOUNT_KINDS,
  ACCOUNT_LABEL_MAX,
  ACCOUNT_LIMIT_MAX,
  ACCOUNT_LIMIT_MIN,
  ACCOUNT_LOCAL_ENGINES,
  ACCOUNT_PROFILE_KINDS,
  ACCOUNT_SIGN_IN_KINDS,
  ACCOUNTS_MAX,
  listBots,
  type AccountKind,
  type AccountSignInState,
  type AccountSettingsView,
  type AccountView,
  type BotSummary,
  type MajarraBridge,
} from '../bridge';
import { engineName } from '../bots/engineNames';
import { fillTemplate, formatUsd } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { useMotionStill } from '../motion/motionSetting';
import { Skeleton } from '../states/Skeleton';
import { ACCOUNT_LOGOS, accountLetters } from './logos';
import {
  addAccount,
  checkSignIn,
  listAccounts,
  removeAccount,
  reorderAccounts,
  setAccountSettings,
  signInAccount,
  updateAccount,
} from './api';

/**
 * Accounts (owner, 2026-12-17): every AI account the person connected, as a card in the order
 * Majarra uses them, for all bots or for one bot. Each card has its logo, plan, a usage meter that
 * fills, and a limit slider (default 90%): when a chat's account reaches it, the chat moves to the
 * next card with a HANDOVER.md. Cards are dragged into order (or moved with their buttons, by
 * keyboard), and glide to their new places. A second plan of Claude Code or Codex is its own
 * profile, signed in once in a terminal window that runs the tool's own login. No key, token or
 * e-mail is shown or typed here.
 */

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; accounts: AccountView[]; ownOrder: boolean; settings: AccountSettingsView };

const KIND_WORDS: Readonly<Record<AccountKind, MessageKey>> = {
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
const KIND_ENGINE: Readonly<Record<AccountKind, string>> = {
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

const SIGN_IN_KINDS: readonly AccountKind[] = ACCOUNT_SIGN_IN_KINDS;
const USD_CAP_KINDS: readonly AccountKind[] = ['api_key'];
const TOKEN_CAP_KINDS: readonly AccountKind[] = ['copilot', 'devin', 'local', 'google_plan', 'grok_plan', 'cursor_plan'];

/** What each subscription's terms allow, as its policy row in main says (null: no limit to show). */
const TERMS_NOTE: Readonly<Partial<Record<AccountKind, MessageKey>>> = {
  codex_plan: 'subsTermsChatOnly',
  copilot: 'subsTermsChatOnly',
  google_plan: 'subsTermsAntigravity',
  grok_plan: 'subsTermsChatOnly',
  cursor_plan: 'subsTermsCursor',
};

type SignInStatus = AccountSignInState | 'checking';

const STATUS_WORDS: Readonly<Record<SignInStatus, MessageKey>> = {
  checking: 'subsChecking',
  signed_in: 'subsSignedIn',
  signed_out: 'subsSignedOut',
  not_installed: 'subsNotInstalled',
  unknown: 'subsUnknown',
};

type Style = CSSProperties & Record<`--${string}`, string | number>;

function Logo({ engine }: { engine: string }) {
  const logo = ACCOUNT_LOGOS[engine];
  if (!logo) {
    return (
      <span className="account-logo account-logo--letters" aria-hidden="true">
        {accountLetters(engineName(engine))}
      </span>
    );
  }
  return (
    <span className="account-logo" aria-hidden="true">
      <svg viewBox="0 0 24 24" focusable="false">
        <path d={logo.path} />
      </svg>
    </span>
  );
}

/** Cards glide from where they were to where they are now (FLIP: transform only, STYLE §5). */
function useGlide(list: React.RefObject<HTMLOListElement | null>, order: string, still: boolean) {
  const before = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const cards = [...el.querySelectorAll<HTMLElement>('[data-account-id]')];
    const now = new Map(cards.map((c) => [c.dataset.accountId ?? '', c.getBoundingClientRect().top]));
    if (!still && typeof requestAnimationFrame === 'function') {
      for (const card of cards) {
        const was = before.current.get(card.dataset.accountId ?? '');
        const is = now.get(card.dataset.accountId ?? '');
        if (was === undefined || is === undefined || was === is) continue;
        card.style.transition = 'none';
        card.style.transform = `translateY(${was - is}px)`;
        requestAnimationFrame(() => {
          card.style.transition = '';
          card.style.transform = '';
        });
      }
    }
    before.current = now;
  }, [list, order, still]);
}

export function AccountsSection({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const titleId = useId();
  const scopeId = useId();
  const sameHintId = useId();
  const askHintId = useId();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [bots, setBots] = useState<BotSummary[]>([]);
  const [scope, setScope] = useState<string>('');
  const [notice, setNotice] = useState<{ text: string; problem: boolean } | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const alive = useRef(true);
  const list = useRef<HTMLOListElement>(null);
  const motionStill = useMotionStill();
  const botId = scope === '' ? undefined : scope;

  const reload = (forBot = botId) =>
    void listAccounts(bridge, forBot).then((r) => {
      if (!alive.current) return;
      setLoad(r.ok ? { status: 'ready', ...r.value } : { status: 'error' });
    });

  useEffect(() => {
    alive.current = true;
    reload();
    void listBots(bridge).then((r) => {
      if (alive.current && r.ok) setBots(r.bots);
    });
    return () => {
      alive.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge]);

  const accounts = load.status === 'ready' ? load.accounts : [];
  useGlide(list, accounts.map((a) => a.accountId).join(','), motionStill);

  if (load.status === 'loading') {
    return (
      <section className="phone" aria-label={t('accTitle')}>
        <p className="sr-only">{t('accLoading')}</p>
        <Skeleton variant="list" />
      </section>
    );
  }
  if (load.status === 'error') {
    return (
      <section className="phone" aria-label={t('accTitle')}>
        <div className="catalogue-sync">
          <p className="sand small">{t('accLoadFailed')}</p>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setLoad({ status: 'loading' });
              reload();
            }}
          >
            {t('connRetry')}
          </button>
        </div>
      </section>
    );
  }

  const ready = load;
  const say = (key: MessageKey, values: Record<string, string> = {}, problem = false) => setNotice({ text: fillTemplate(t(key), values), problem });

  const replace = (account: AccountView) =>
    setLoad({ ...ready, accounts: ready.accounts.map((a) => (a.accountId === account.accountId ? account : a)) });

  const order = async (ids: string[]) => {
    const previous = ready.accounts;
    const byId = new Map(previous.map((a) => [a.accountId, a]));
    setLoad({ ...ready, accounts: ids.map((id) => byId.get(id)).filter((a): a is AccountView => a !== undefined), ownOrder: botId !== undefined || ready.ownOrder });
    const ok = await reorderAccounts(bridge, ids, botId);
    if (!alive.current) return;
    if (!ok) {
      setLoad({ ...ready, accounts: previous });
      say('accOrderFailed', {}, true);
      return;
    }
    say('accOrderSaved');
  };

  const move = (from: number, to: number) => {
    if (to < 0 || to >= ready.accounts.length || from === to) return;
    const ids = ready.accounts.map((a) => a.accountId);
    const [id] = ids.splice(from, 1);
    if (id === undefined) return;
    ids.splice(to, 0, id);
    void order(ids);
  };

  const onDrop = (e: DragEvent, target: string) => {
    e.preventDefault();
    const source = dragging ?? e.dataTransfer.getData('text/plain');
    setDragging(null);
    const from = ready.accounts.findIndex((a) => a.accountId === source);
    const to = ready.accounts.findIndex((a) => a.accountId === target);
    if (from >= 0 && to >= 0) move(from, to);
  };

  const saveSetting = async (patch: Partial<AccountSettingsView>) => {
    const r = await setAccountSettings(bridge, patch);
    if (!alive.current) return;
    if (r.ok) setLoad({ ...ready, settings: r.value });
    else say('accSaveFailed', {}, true);
  };

  const ownBotName = bots.find((b) => b.id === botId)?.name ?? '';

  return (
    <section className="phone accounts" aria-labelledby={titleId}>
      <div className="catalogue-head">
        <h3 id={titleId} className="catalogue-title">
          {t('accTitle')}
        </h3>
        <p className="sand small">{t('accIntro')}</p>
      </div>

      <Subscriptions bridge={bridge} accounts={ready.accounts} full={ready.accounts.length >= ACCOUNTS_MAX} onChanged={() => reload()} say={say} />

      <div className="accounts-scope">
        <label htmlFor={scopeId}>{t('accOrderFor')}</label>
        <select
          id={scopeId}
          className="field"
          value={scope}
          onChange={(e) => {
            setScope(e.target.value);
            setNotice(null);
            setLoad({ status: 'loading' });
            reload(e.target.value === '' ? undefined : e.target.value);
          }}
        >
          <option value="">{t('accOrderAllBots')}</option>
          {bots.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
        {botId !== undefined &&
          (ready.ownOrder ? (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() =>
                void reorderAccounts(bridge, [], botId).then((ok) => {
                  if (!alive.current) return;
                  if (ok) {
                    say('accOrderShared', { bot: ownBotName });
                    reload();
                  } else say('accOrderFailed', {}, true);
                })
              }
            >
              {t('accUseSharedOrder')}
            </button>
          ) : (
            <p className="field-hint">{fillTemplate(t('accFollowsShared'), { bot: ownBotName })}</p>
          ))}
      </div>

      {ready.accounts.length === 0 ? (
        <p className="sand small accounts-empty">{t('accEmpty')}</p>
      ) : (
        <ol className="accounts-list" ref={list} aria-label={t('accListLabel')}>
          {ready.accounts.map((account, index) => (
            <AccountCard
              key={account.accountId}
              bridge={bridge}
              account={account}
              index={index}
              count={ready.accounts.length}
              dragging={dragging === account.accountId}
              onMove={(to) => move(index, to)}
              onDragStart={(e) => {
                setDragging(account.accountId);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', account.accountId);
              }}
              onDragEnd={() => setDragging(null)}
              onDrop={(e) => onDrop(e, account.accountId)}
              onSaved={replace}
              onRemoved={() => {
                say('accRemoved', { name: account.label });
                reload();
              }}
              say={say}
            />
          ))}
        </ol>
      )}

      {notice && (
        <p role={notice.problem ? 'alert' : 'status'} className={notice.problem ? 'sand small accounts-notice' : 'small accounts-notice'}>
          {notice.text}
        </p>
      )}

      <AddAccount
        bridge={bridge}
        full={ready.accounts.length >= ACCOUNTS_MAX}
        onAdded={(account) => {
          say(account.ownProfile ? 'accAddedSignIn' : 'accAdded', { name: account.label });
          reload();
        }}
        onFailed={() => say('accSaveFailed', {}, true)}
      />

      <div className="accounts-settings">
        <label className="memory-check">
          <input
            type="checkbox"
            role="switch"
            checked={ready.settings.askBeforeSwitch}
            aria-describedby={askHintId}
            onChange={(e) => void saveSetting({ askBeforeSwitch: e.target.checked })}
          />
          <span>{t('accAskBefore')}</span>
        </label>
        <p id={askHintId} className="field-hint">
          {t('accAskBeforeHint')}
        </p>
        <label className="memory-check">
          <input
            type="checkbox"
            role="switch"
            checked={ready.settings.sameCompany}
            aria-describedby={sameHintId}
            onChange={(e) => void saveSetting({ sameCompany: e.target.checked })}
          />
          <span>{t('accSameCompany')}</span>
        </label>
        <p id={sameHintId} className="field-hint accounts-warning">
          {t('accSameCompanyWarning')}
        </p>
        <p className="field-hint">{t('accNeverMoreAccess')}</p>
      </div>
    </section>
  );
}

/**
 * Subscriptions (owner, 2026-12-19: "sign in to use your own subscription, not an API key"): one
 * row per subscription, first in Accounts, with whether its tool is signed in (main asks the tool
 * itself), a Sign in button that runs the tool's own sign-in, Check again, and what its terms
 * allow. A provider with no account yet gets one row too: Sign in adds the account first.
 */
function Subscriptions({
  bridge,
  accounts,
  full,
  onChanged,
  say,
}: {
  bridge: MajarraBridge;
  accounts: AccountView[];
  full: boolean;
  onChanged: () => void;
  say: (key: MessageKey, values?: Record<string, string>, problem?: boolean) => void;
}) {
  const t = useT();
  const titleId = useId();
  const [status, setStatus] = useState<Record<string, SignInStatus>>({});
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const checkedOnce = useRef(false);
  const plans = accounts.filter((a) => SIGN_IN_KINDS.includes(a.kind));

  const check = async (accountId?: string) => {
    const ids = accountId === undefined ? plans.map((a) => a.accountId) : [accountId];
    setStatus((s) => ({ ...s, ...Object.fromEntries(ids.map((id) => [id, 'checking' as const])) }));
    const r = await checkSignIn(bridge, accountId);
    if (!alive.current) return;
    if (!r.ok) {
      setStatus((s) => ({ ...s, ...Object.fromEntries(ids.map((id) => [id, 'unknown' as const])) }));
      return;
    }
    setStatus((s) => ({ ...s, ...Object.fromEntries(r.value.map((x) => [x.accountId, x.state])) }));
  };

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // One check of every subscription when the list first shows; later only on Check again.
  useEffect(() => {
    if (checkedOnce.current || plans.length === 0) return;
    checkedOnce.current = true;
    void check();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plans.length]);

  const signIn = async (account: AccountView | null, kind: AccountKind) => {
    if (busy) return;
    setBusy(true);
    let target = account;
    const name = engineName(KIND_ENGINE[kind]);
    if (target === null) {
      const added = await addAccount(bridge, { kind, engine: KIND_ENGINE[kind], label: name.slice(0, ACCOUNT_LABEL_MAX) });
      if (!alive.current) return;
      if (!added.ok) {
        setBusy(false);
        return say('accSaveFailed', {}, true);
      }
      target = added.value;
      onChanged();
    }
    const r = await signInAccount(bridge, target.accountId);
    if (!alive.current) return;
    setBusy(false);
    if (!r.ok) return say('accSaveFailed', {}, true);
    if (r.value.opened) return say('subsSignInStarted', { name });
    say(r.value.problem === 'no_terminal' ? 'accSignInNoTerminal' : 'accSignInFailed', {}, true);
  };

  type Row = { key: string; kind: AccountKind; account: AccountView | null };
  const rows: Row[] = SIGN_IN_KINDS.flatMap((kind): Row[] => {
    const mine = plans.filter((a) => a.kind === kind);
    return mine.length === 0 ? [{ key: kind, kind, account: null }] : mine.map((a) => ({ key: a.accountId, kind, account: a }));
  });

  return (
    <section className="subscriptions" aria-labelledby={titleId}>
      <h4 id={titleId} className="catalogue-title">
        {t('subsTitle')}
      </h4>
      <p className="sand small">{t('subsIntro')}</p>
      <ul className="model-api-list" aria-label={t('subsListLabel')}>
        {rows.map(({ key, kind, account }) => {
          const engine = KIND_ENGINE[kind];
          const name = engineName(engine);
          const state: SignInStatus | 'not_added' =
            account === null ? 'not_added' : (status[account.accountId] ?? (account.needsSignIn ? 'signed_out' : 'checking'));
          const note = TERMS_NOTE[kind];
          return (
            <li key={key} className="model-api-row" data-subscription={kind} data-sign-in={state}>
              <div className="phone-topic-row">
                <Logo engine={engine} />
                <span lang="en" dir="ltr" className="model-api-name">
                  {name}
                </span>
                {account !== null && account.label !== name && (
                  <span className="sand small">
                    <bdi>{account.label}</bdi>
                  </span>
                )}
                <span className={state === 'signed_out' ? 'account-tag account-tag--warn small' : 'account-tag small'} role="status">
                  {t(state === 'not_added' ? 'subsNotAdded' : STATUS_WORDS[state])}
                </span>
              </div>
              {state === 'not_installed' && <p className="field-hint">{fillTemplate(t('subsInstallFirst'), { name })}</p>}
              {note !== undefined && <p className="field-hint">{t(note)}</p>}
              <div className="phone-topic-row">
                {state !== 'signed_in' && (
                  <button
                    type="button"
                    className="btn btn-outline"
                    disabled={busy || (account === null && full)}
                    aria-label={fillTemplate(t('subsSignInNamed'), { name })}
                    onClick={() => void signIn(account, kind)}
                  >
                    {t('accSignIn')}
                  </button>
                )}
                {account !== null && (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={state === 'checking'}
                    aria-label={fillTemplate(t('subsCheckAgainNamed'), { name })}
                    onClick={() => void check(account.accountId)}
                  >
                    {t('subsCheckAgain')}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function usageWords(t: ReturnType<typeof useT>, a: AccountView): string {
  const u = a.usage;
  if (u.percent === null) return t(SIGN_IN_KINDS.includes(a.kind) ? 'accUsageNoReport' : 'accUsageNotMeasured');
  const percent = String(Math.round(u.percent));
  if (u.source === 'spend' && a.capUsd !== null) return fillTemplate(t('accUsageSpend'), { spent: formatUsd(u.monthUsd), cap: formatUsd(a.capUsd), percent });
  if (u.source === 'tokens' && a.capTokens !== null)
    return fillTemplate(t('accUsageTokens'), { used: u.monthTokens.toLocaleString(), cap: a.capTokens.toLocaleString(), percent });
  return fillTemplate(t('accUsageReported'), { percent });
}

function AccountCard({
  bridge,
  account,
  index,
  count,
  dragging,
  onMove,
  onDragStart,
  onDragEnd,
  onDrop,
  onSaved,
  onRemoved,
  say,
}: {
  bridge: MajarraBridge;
  account: AccountView;
  index: number;
  count: number;
  dragging: boolean;
  onMove: (to: number) => void;
  onDragStart: (e: DragEvent) => void;
  onDragEnd: () => void;
  onDrop: (e: DragEvent) => void;
  onSaved: (a: AccountView) => void;
  onRemoved: () => void;
  say: (key: MessageKey, values?: Record<string, string>, problem?: boolean) => void;
}) {
  const t = useT();
  const nameId = useId();
  const limitId = useId();
  const capId = useId();
  const [limit, setLimit] = useState(account.limitPercent);
  const [cap, setCap] = useState(() => capText(account));
  const [confirming, setConfirming] = useState(false);
  const [over, setOver] = useState(false);
  const percent = account.usage.percent;
  const near = percent !== null && percent >= account.limitPercent;

  // A limit saved elsewhere (or put back after a failed save) moves the slider with it.
  const [savedLimit, setSavedLimit] = useState(account.limitPercent);
  if (savedLimit !== account.limitPercent) {
    setSavedLimit(account.limitPercent);
    setLimit(account.limitPercent);
  }

  const commitLimit = async () => {
    if (limit === account.limitPercent) return;
    const r = await updateAccount(bridge, { accountId: account.accountId, limitPercent: limit });
    if (r.ok) {
      onSaved(r.value);
      say('accLimitSaved', { name: account.label, percent: String(r.value.limitPercent) });
    } else {
      setLimit(account.limitPercent);
      say('accSaveFailed', {}, true);
    }
  };

  const commitCap = async (e: FormEvent) => {
    e.preventDefault();
    const text = cap.replace(/[\s$,]/g, '');
    const value = text === '' ? null : Number(text);
    if (value !== null && (!Number.isFinite(value) || value < 0)) {
      say('accCapBad', {}, true);
      return;
    }
    const usd = USD_CAP_KINDS.includes(account.kind);
    const r = await updateAccount(bridge, usd ? { accountId: account.accountId, capUsd: value } : { accountId: account.accountId, capTokens: value === null ? null : Math.round(value) });
    if (r.ok) {
      onSaved(r.value);
      say('accCapSaved', { name: account.label });
    } else say('accSaveFailed', {}, true);
  };

  const signIn = async () => {
    const r = await signInAccount(bridge, account.accountId);
    if (!r.ok) return say('accSaveFailed', {}, true);
    if (r.value.opened) return say('accSignInOpened', { name: account.label });
    say(r.value.problem === 'no_terminal' ? 'accSignInNoTerminal' : 'accSignInFailed', {}, true);
  };

  const fill: Style = { '--fill': percent === null ? 0 : percent / 100 };
  const mark: Style = { '--limit': account.limitPercent / 100 };

  return (
    <li
      className="account-card"
      data-account-id={account.accountId}
      data-dragging={dragging || undefined}
      data-over={over || undefined}
      data-near={near || undefined}
      aria-labelledby={nameId}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (!over) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        onDrop(e);
      }}
    >
      <span
        className="account-grip"
        draggable
        role="img"
        aria-label={fillTemplate(t('accDragHandle'), { name: account.label })}
        title={t('accDragHint')}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
      >
        ⋮⋮
      </span>
      <span className="account-place" aria-hidden="true">
        {index + 1}
      </span>
      <Logo engine={account.engine} />
      <div className="account-body">
        <div className="account-head">
          <strong id={nameId} className="account-name">
            <bdi>{account.label}</bdi>
          </strong>
          <span className="account-kind small sand">
            {t(KIND_WORDS[account.kind])}
            {account.kind === 'api_key' || account.kind === 'local' ? ` · ${engineName(account.engine)}` : ''}
            {account.planName ? ` · ` : ''}
            {account.planName && <bdi>{account.planName}</bdi>}
          </span>
          {account.ownProfile && <span className="account-tag small">{t('accOwnSignIn')}</span>}
          {account.needsSignIn && <span className="account-tag account-tag--warn small">{t('accNeedsSignIn')}</span>}
        </div>
        <div
          className="account-meter"
          role="meter"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent === null ? undefined : Math.round(percent)}
          aria-valuetext={usageWords(t, account)}
          aria-label={fillTemplate(t('accMeterLabel'), { name: account.label })}
        >
          <span className="account-meter-fill" style={fill} data-none={percent === null || undefined} />
          <span className="account-meter-limit" style={mark} aria-hidden="true" />
        </div>
        <p className="account-usage small">{usageWords(t, account)}</p>
        <div className="account-limit">
          <label htmlFor={limitId}>{fillTemplate(t('accSwitchAt'), { percent: String(limit) })}</label>
          <input
            id={limitId}
            type="range"
            min={ACCOUNT_LIMIT_MIN}
            max={ACCOUNT_LIMIT_MAX}
            step={5}
            value={limit}
            onChange={(e) => setLimit(Number(e.target.value))}
            onPointerUp={() => void commitLimit()}
            onKeyUp={() => void commitLimit()}
            onBlur={() => void commitLimit()}
          />
        </div>
        {(USD_CAP_KINDS.includes(account.kind) || TOKEN_CAP_KINDS.includes(account.kind)) && (
          <form className="account-cap" onSubmit={(e) => void commitCap(e)}>
            <label htmlFor={capId}>{t(USD_CAP_KINDS.includes(account.kind) ? 'accCapUsd' : 'accCapTokens')}</label>
            <input id={capId} className="field" inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} />
            <button type="submit" className="btn btn-ghost">
              {t('accSaveCap')}
            </button>
          </form>
        )}
        <div className="account-actions">
          <button type="button" className="btn btn-ghost" disabled={index === 0} onClick={() => onMove(index - 1)} aria-label={fillTemplate(t('accMoveUpNamed'), { name: account.label })}>
            {t('accMoveUp')}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={index === count - 1}
            onClick={() => onMove(index + 1)}
            aria-label={fillTemplate(t('accMoveDownNamed'), { name: account.label })}
          >
            {t('accMoveDown')}
          </button>
          {SIGN_IN_KINDS.includes(account.kind) && (
            <button type="button" className="btn btn-outline" onClick={() => void signIn()}>
              {t('accSignIn')}
            </button>
          )}
          {confirming ? (
            <>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() =>
                  void removeAccount(bridge, account.accountId).then((ok) => {
                    setConfirming(false);
                    if (ok) onRemoved();
                    else say('accSaveFailed', {}, true);
                  })
                }
              >
                {fillTemplate(t('accRemoveConfirm'), { name: account.label })}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setConfirming(false)}>
                {t('accKeep')}
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-ghost" onClick={() => setConfirming(true)}>
              {t('accRemove')}
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

function capText(a: AccountView): string {
  if (USD_CAP_KINDS.includes(a.kind)) return a.capUsd === null ? '' : String(a.capUsd);
  return a.capTokens === null ? '' : String(a.capTokens);
}

function AddAccount({
  bridge,
  full,
  onAdded,
  onFailed,
}: {
  bridge: MajarraBridge;
  full: boolean;
  onAdded: (a: AccountView) => void;
  onFailed: () => void;
}) {
  const t = useT();
  const kindId = useId();
  const engineId = useId();
  const labelId = useId();
  const planId = useId();
  const profileHintId = useId();
  const [kind, setKind] = useState<AccountKind>('claude_plan');
  const [engine, setEngine] = useState(KIND_ENGINE.claude_plan);
  const [label, setLabel] = useState('');
  const [planName, setPlanName] = useState('');
  const [ownProfile, setOwnProfile] = useState(false);
  const [busy, setBusy] = useState(false);
  const engines = kind === 'api_key' ? ACCOUNT_KEY_ENGINES : kind === 'local' ? ACCOUNT_LOCAL_ENGINES : null;
  const canProfile = ACCOUNT_PROFILE_KINDS.includes(kind);
  const name = label.trim() === '' ? (engines ? engineName(engine) : t(KIND_WORDS[kind])) : label.trim();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (full || busy) return;
    setBusy(true);
    const r = await addAccount(bridge, {
      kind,
      engine,
      label: name.slice(0, ACCOUNT_LABEL_MAX),
      ...(planName.trim() !== '' && { planName: planName.trim() }),
      ...(canProfile && ownProfile && { ownProfile: true }),
    });
    setBusy(false);
    if (!r.ok) return onFailed();
    setLabel('');
    setPlanName('');
    setOwnProfile(false);
    onAdded(r.value);
  };

  return (
    <details className="accounts-add">
      <summary className="btn btn-outline">{t('accAdd')}</summary>
      <form className="accounts-add-form" onSubmit={(e) => void submit(e)}>
        <label htmlFor={kindId}>{t('accAddKind')}</label>
        <select
          id={kindId}
          className="field"
          value={kind}
          onChange={(e) => {
            const next = e.target.value as AccountKind;
            setKind(next);
            setEngine(KIND_ENGINE[next]);
            if (!ACCOUNT_PROFILE_KINDS.includes(next)) setOwnProfile(false);
          }}
        >
          {ACCOUNT_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(KIND_WORDS[k])}
            </option>
          ))}
        </select>
        {engines && (
          <>
            <label htmlFor={engineId}>{t('accAddEngine')}</label>
            <select id={engineId} className="field" value={engine} onChange={(e) => setEngine(e.target.value)}>
              {engines.map((id) => (
                <option key={id} value={id}>
                  {engineName(id)}
                </option>
              ))}
            </select>
          </>
        )}
        <label htmlFor={labelId}>{t('accAddName')}</label>
        <input id={labelId} className="field" maxLength={ACCOUNT_LABEL_MAX} value={label} placeholder={name} onChange={(e) => setLabel(e.target.value)} />
        {kind !== 'api_key' && kind !== 'local' && (
          <>
            <label htmlFor={planId}>{t('accAddPlan')}</label>
            <input id={planId} className="field" maxLength={40} value={planName} onChange={(e) => setPlanName(e.target.value)} />
          </>
        )}
        {canProfile && (
          <>
            <label className="memory-check">
              <input type="checkbox" checked={ownProfile} aria-describedby={profileHintId} onChange={(e) => setOwnProfile(e.target.checked)} />
              <span>{t('accAddOwnProfile')}</span>
            </label>
            <p id={profileHintId} className="field-hint">
              {t('accAddOwnProfileHint')}
            </p>
          </>
        )}
        {kind === 'api_key' && <p className="field-hint">{t('accAddKeyHint')}</p>}
        <button type="submit" className="btn btn-primary" disabled={full || busy}>
          {t('accAddButton')}
        </button>
        {full && <p className="field-hint">{t('accFull')}</p>}
      </form>
    </details>
  );
}
