import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ACCOUNT_LABEL_MAX, type AccountKind, type AccountSignInState, type AccountView, type MajarraBridge } from '../bridge';
import { engineName } from '../bots/engineNames';
import { listTools, type ToolId } from '../engines/installTools';
import { ToolInstall } from '../engines/ToolInstall';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { RowMenu } from '../states/RowMenu';
import { AccountLogo } from './AccountLogo';
import { DevinRow } from './DevinRow';
import { addAccount, checkSignIn, signInAccount } from './api';
import { KIND_ENGINE, SIGN_IN_KINDS, TERMS_NOTE, type Say } from './kinds';

type SignInStatus = AccountSignInState | 'checking';

const STATUS_WORDS: Readonly<Record<SignInStatus | 'not_added', MessageKey>> = {
  not_added: 'subsNotAdded',
  checking: 'subsChecking',
  signed_in: 'subsSignedIn',
  signed_out: 'subsSignedOut',
  not_installed: 'subsNotInstalled',
  unknown: 'subsUnknown',
};

interface SubscriptionsProps {
  bridge: MajarraBridge;
  accounts: readonly AccountView[];
  full: boolean;
  onChanged: () => void;
  say: Say;
  /** What the last press did, under the list. */
  notice: ReactNode;
}

/**
 * Subscriptions (owner, 2026-12-19: "sign in to use your own subscription, not an API key"): one
 * row per subscription, first in Accounts, with whether its tool is signed in (main asks the tool
 * itself), the one thing to do next, and what its terms allow. A provider with no account yet gets
 * a row too: Sign in adds the account first. Devin has no sign-in to run, so its row takes a token.
 */
export function Subscriptions({ bridge, accounts, full, onChanged, say, notice }: SubscriptionsProps) {
  const t = useT();
  const titleId = useId();
  const [status, setStatus] = useState<Record<string, SignInStatus>>({});
  /** The tools that are not on this PC, for the rows with no account to ask about. */
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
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

  const lookForTools = useCallback(async () => {
    const tools = await listTools(bridge);
    if (alive.current) setMissing(new Set(tools.filter((tool) => tool.state === 'missing').map((tool) => tool.id)));
  }, [bridge]);
  useEffect(() => {
    alive.current = true;
    void lookForTools();
    return () => {
      alive.current = false;
    };
  }, [lookForTools]);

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
    <section className="app-part subscriptions" aria-labelledby={titleId}>
      <div className="catalogue-head">
        <h3 id={titleId} className="catalogue-title">
          {t('subsTitle')}
        </h3>
        <p className="app-part-intro">{t('subsIntro')}</p>
      </div>
      <ul className="app-rows" aria-label={t('subsListLabel')}>
        {rows.map(({ key, kind, account }) => {
          const engine = KIND_ENGINE[kind];
          const name = engineName(engine);
          const state: SignInStatus | 'not_added' =
            account === null ? (missing.has(engine) ? 'not_installed' : 'not_added') : (status[account.accountId] ?? (account.needsSignIn ? 'signed_out' : 'checking'));
          const note = TERMS_NOTE[kind];
          // The one thing to do next: a missing tool is installed, one that gave no answer is asked again, else it is signed in to.
          const next = state === 'signed_in' || state === 'checking' ? null : state === 'not_installed' ? 'install' : state === 'unknown' ? 'check' : 'sign_in';
          const signInBlocked = busy || (account === null && full);
          return (
            <li key={key} className="app-row" data-subscription={kind} data-sign-in={state}>
              <AccountLogo engine={engine} />
              <div className="app-words">
                <span className="app-title">
                  <span className="connection-name">{name}</span>
                  {account !== null && account.label !== name && (
                    <span className="app-state">
                      <bdi>{account.label}</bdi>
                    </span>
                  )}
                </span>
                {note !== undefined && <span className="app-state">{t(note)}</span>}
              </div>
              <div className="app-end">
                <span className="tag account-word" data-tone={state === 'signed_out' ? 'needs-you' : undefined} role="status">
                  {t(STATUS_WORDS[state])}
                </span>
                {next === 'sign_in' && (
                  <button
                    type="button"
                    className="btn btn-small"
                    disabled={signInBlocked}
                    aria-label={fillTemplate(t('actionNamed'), { action: t('accSignIn'), name })}
                    onClick={() => void signIn(account, kind)}
                  >
                    {t('accSignIn')}
                  </button>
                )}
                {next === 'install' && (
                  <ToolInstall
                    bridge={bridge}
                    engine={engine as ToolId}
                    action="install"
                    onDone={() => {
                      void lookForTools();
                      // The sheet signs in too, and adds the account when it does.
                      if (account === null) onChanged();
                      else void check(account.accountId);
                    }}
                  />
                )}
                {next === 'check' && account !== null && (
                  <button
                    type="button"
                    className="btn btn-small"
                    aria-label={fillTemplate(t('actionNamed'), { action: t('subsCheckAgain'), name })}
                    onClick={() => void check(account.accountId)}
                  >
                    {t('subsCheckAgain')}
                  </button>
                )}
                {account !== null && (
                  <RowMenu
                    label={fillTemplate(t('subsMenuFor'), { name: account.label })}
                    items={[
                      ...(next === 'check'
                        ? []
                        : [{ id: 'check', label: t('subsCheckAgain'), icon: 'refresh' as const, disabled: state === 'checking', run: () => void check(account.accountId) }]),
                      ...(next === 'sign_in'
                        ? []
                        : [
                            {
                              id: 'sign-in',
                              label: t(state === 'signed_in' ? 'accNeedsSignIn' : 'accSignIn'),
                              icon: 'external' as const,
                              disabled: signInBlocked,
                              run: () => void signIn(account, kind),
                            },
                          ]),
                    ]}
                  />
                )}
              </div>
            </li>
          );
        })}
        <DevinRow bridge={bridge} hasAccount={accounts.some((a) => a.kind === 'devin')} full={full} onChanged={onChanged} say={say} />
      </ul>
      {notice}
    </section>
  );
}
