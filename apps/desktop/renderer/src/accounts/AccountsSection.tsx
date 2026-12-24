import { useEffect, useId, useLayoutEffect, useRef, useState, type DragEvent } from 'react';
import { ACCOUNTS_MAX, listBots, type AccountSettingsView, type AccountView, type BotSummary, type MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { useMotionStill } from '../motion/motionSetting';
import { Skeleton } from '../states/Skeleton';
import { AccountRow } from './AccountRow';
import { AddAccount } from './AddAccount';
import { Subscriptions } from './Subscriptions';
import { listAccounts, reorderAccounts, setAccountSettings } from './api';
import type { Say } from './kinds';

/**
 * Accounts (owner, 2026-12-17): the subscriptions to sign in to, then every AI account in the order
 * Majarra uses them, for all bots or for one bot. A row has its logo, plan and a usage bar with the
 * limit marked on it (default 90%): when a chat's account reaches it, the chat moves to the next
 * row with a HANDOVER.md. Rows are dragged into order, or moved from their menu by keyboard, and
 * glide to their new places. A second plan of Claude Code or Codex is its own profile, signed in
 * once in a terminal window that runs the tool's own login. No key, token or e-mail is shown or
 * typed here.
 */

type Notice = { text: string; problem: boolean } | null;

/** What just happened, next to what was pressed. Empty it takes no room, and is there to be read out. */
function NoticeLine({ notice }: { notice: Notice }) {
  return (
    <p role={notice?.problem ? 'alert' : 'status'} className={notice?.problem ? 'connections-error' : 'connections-notice accounts-notice'}>
      {notice?.text}
    </p>
  );
}

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; accounts: AccountView[]; ownOrder: boolean; settings: AccountSettingsView };

/** Rows glide from where they were to where they are now (FLIP: transform only, STYLE §5). */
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
  const rulesId = useId();
  const sameHintId = useId();
  const askHintId = useId();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [bots, setBots] = useState<BotSummary[]>([]);
  const [scope, setScope] = useState<string>('');
  /** Whose order the list shows: until the picked bot's order arrives, the one before it stays on screen. */
  const [shownScope, setShownScope] = useState<string>('');
  const moved = useRef<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [signInNotice, setSignInNotice] = useState<Notice>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const alive = useRef(true);
  const list = useRef<HTMLOListElement>(null);
  const motionStill = useMotionStill();
  const botId = scope === '' ? undefined : scope;

  const asked = useRef(0);
  const reload = (forBot = botId) => {
    asked.current += 1;
    const mine = asked.current;
    void listAccounts(bridge, forBot).then((r) => {
      // Two bots picked quickly: only the last answer counts.
      if (!alive.current || mine !== asked.current) return;
      setLoad(r.ok ? { status: 'ready', ...r.value } : { status: 'error' });
      setShownScope(forBot ?? '');
    });
  };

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
  const orderKey = accounts.map((a) => a.accountId).join(',');
  useGlide(list, orderKey, motionStill);

  // A row moved from its menu keeps the focus on that menu's button, in its new place.
  useEffect(() => {
    if (moved.current === null) return;
    list.current?.querySelector<HTMLElement>(`[data-row-menu="${moved.current}"]`)?.focus();
    moved.current = null;
  }, [orderKey]);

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
            className="btn"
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
  const pending = scope !== shownScope;
  const full = ready.accounts.length >= ACCOUNTS_MAX;
  const sayIn =
    (set: (notice: Notice) => void): Say =>
    (key, values = {}, problem = false) =>
      set({ text: fillTemplate(t(key), values), problem });
  const say = sayIn(setNotice);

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
    if (pending || to < 0 || to >= ready.accounts.length || from === to) return;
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
    <div className="accounts">
      <Subscriptions bridge={bridge} accounts={ready.accounts} full={full} onChanged={() => reload()} say={sayIn(setSignInNotice)} notice={<NoticeLine notice={signInNotice} />} />

      <section className="app-part" aria-labelledby={titleId}>
        <div className="catalogue-head">
          <h3 id={titleId} className="catalogue-title">
            {t('accTitle')}
          </h3>
          <p className="app-part-intro">{t('accIntro')}</p>
        </div>

        <div className="accounts-scope">
          <label className="field-label" htmlFor={scopeId}>
            {t('accOrderFor')}
          </label>
          <select
            id={scopeId}
            className="field"
            value={scope}
            onChange={(e) => {
              setScope(e.target.value);
              setNotice(null);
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
            !pending &&
            (ready.ownOrder ? (
              <button
                type="button"
                className="btn btn-quiet"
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
          <p className="connections-empty">{t('accEmpty')}</p>
        ) : (
          <ol className="app-rows accounts-list" ref={list} aria-label={t('accListLabel')} aria-busy={pending || undefined}>
            {ready.accounts.map((account, index) => (
              <AccountRow
                key={account.accountId}
                bridge={bridge}
                account={account}
                index={index}
                count={ready.accounts.length}
                dragging={dragging === account.accountId}
                onMove={(to) => {
                  moved.current = account.accountId;
                  move(index, to);
                }}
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

        <AddAccount
          bridge={bridge}
          full={full}
          onAdded={(account) => {
            say(account.ownProfile ? 'accAddedSignIn' : 'accAdded', { name: account.label });
            reload();
          }}
          onFailed={() => say('accSaveFailed', {}, true)}
        />

        <NoticeLine notice={notice} />
      </section>

      <section className="app-part accounts-rules" aria-labelledby={rulesId}>
        <h3 id={rulesId} className="catalogue-title">
          {t('accRulesTitle')}
        </h3>
        <div className="accounts-rule">
          <label className="setting">
            <span>{t('accAskBefore')}</span>
            <input
              type="checkbox"
              role="switch"
              checked={ready.settings.askBeforeSwitch}
              aria-describedby={askHintId}
              onChange={(e) => void saveSetting({ askBeforeSwitch: e.target.checked })}
            />
          </label>
          <p id={askHintId} className="field-hint">
            {t('accAskBeforeHint')}
          </p>
        </div>
        <div className="accounts-rule">
          <label className="setting">
            <span>{t('accSameCompany')}</span>
            <input
              type="checkbox"
              role="switch"
              checked={ready.settings.sameCompany}
              aria-describedby={sameHintId}
              onChange={(e) => void saveSetting({ sameCompany: e.target.checked })}
            />
          </label>
          <p id={sameHintId} className="field-hint">
            {t('accSameCompanyWarning')}
          </p>
        </div>
        <p className="field-hint">{t('accNeverMoreAccess')}</p>
      </section>
    </div>
  );
}
