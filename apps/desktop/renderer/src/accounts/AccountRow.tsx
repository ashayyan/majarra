import { useEffect, useId, useRef, useState, type CSSProperties, type DragEvent, type FormEvent } from 'react';
import { ACCOUNT_LIMIT_MAX, ACCOUNT_LIMIT_MIN, type AccountView, type MajarraBridge } from '../bridge';
import { engineName } from '../bots/engineNames';
import { fillTemplate, formatUsd } from '../galaxy/model';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { RowMenu } from '../states/RowMenu';
import { AccountLogo } from './AccountLogo';
import { removeAccount, signInAccount, updateAccount } from './api';
import { showKeyField, showTokenRow } from './keyField';
import { KIND_WORDS, SIGN_IN_KINDS, TOKEN_CAP_KINDS, USD_CAP_KINDS, type Say } from './kinds';

type Style = CSSProperties & Record<`--${string}`, string | number>;

function usageWords(t: ReturnType<typeof useT>, a: AccountView): string {
  const u = a.usage;
  if (u.percent === null) return t(SIGN_IN_KINDS.includes(a.kind) ? 'accUsageNoReport' : 'accUsageNotMeasured');
  const percent = String(Math.round(u.percent));
  if (u.source === 'spend' && a.capUsd !== null) return fillTemplate(t('accUsageSpend'), { spent: formatUsd(u.monthUsd), cap: formatUsd(a.capUsd), percent });
  if (u.source === 'tokens' && a.capTokens !== null)
    return fillTemplate(t('accUsageTokens'), { used: u.monthTokens.toLocaleString(), cap: a.capTokens.toLocaleString(), percent });
  return fillTemplate(t('accUsageReported'), { percent });
}

function capText(a: AccountView): string {
  if (USD_CAP_KINDS.includes(a.kind)) return a.capUsd === null ? '' : String(a.capUsd);
  return a.capTokens === null ? '' : String(a.capTokens);
}

interface AccountRowProps {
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
  say: Say;
}

/** One account in the order: whose it is, how much of it is used, and its limits behind one button. */
export function AccountRow({ bridge, account, index, count, dragging, onMove, onDragStart, onDragEnd, onDrop, onSaved, onRemoved, say }: AccountRowProps) {
  const t = useT();
  const nameId = useId();
  const limitId = useId();
  const capId = useId();
  const panelId = useId();
  const [limit, setLimit] = useState(account.limitPercent);
  const [cap, setCap] = useState(() => capText(account));
  const [showing, setShowing] = useState<'limits' | 'remove' | null>(null);
  const [over, setOver] = useState(false);
  const row = useRef<HTMLLIElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const percent = account.usage.percent;
  const near = percent !== null && percent >= account.limitPercent;
  const usd = USD_CAP_KINDS.includes(account.kind);
  const signsIn = SIGN_IN_KINDS.includes(account.kind);
  /** A key, a token or a server on this PC has no sign-in to open: say what refused it, and lead to where it is set. */
  const refused = account.needsSignIn && !signsIn;
  const engine = account.kind === 'api_key' || account.kind === 'local' ? engineName(account.engine) : null;

  // A limit saved elsewhere (or put back after a failed save) moves the slider with it.
  const [savedLimit, setSavedLimit] = useState(account.limitPercent);
  if (savedLimit !== account.limitPercent) {
    setSavedLimit(account.limitPercent);
    setLimit(account.limitPercent);
  }

  useEffect(() => {
    if (showing === 'remove') confirm.current?.focus();
  }, [showing]);

  const keep = () => {
    setShowing(null);
    row.current?.querySelector<HTMLElement>('[data-row-menu]')?.focus();
  };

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

  const remove = async () => {
    const ok = await removeAccount(bridge, account.accountId);
    setShowing(null);
    if (ok) onRemoved();
    else say('accSaveFailed', {}, true);
  };

  const fill: Style = { '--used': (percent ?? 0) / 100, '--limit': account.limitPercent / 100 };

  return (
    <li
      ref={row}
      className="app-row account-card"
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
        <span className="account-place" aria-hidden="true">
          {index + 1}
        </span>
        <LineIcon name="grip" />
      </span>
      <AccountLogo engine={account.engine} />
      <div className="app-words">
        <span className="app-title">
          <span id={nameId} className="connection-name">
            <bdi>{account.label}</bdi>
          </span>
          <span className="app-state">
            {t(KIND_WORDS[account.kind])}
            {engine !== null && `, ${engine}`}
            {account.planName !== null && account.planName !== '' && (
              <>
                {', '}
                <bdi>{account.planName}</bdi>
              </>
            )}
          </span>
          {account.ownProfile && <span className="tag">{t('accOwnSignIn')}</span>}
          {refused && (
            <span className="tag account-word" data-tone="needs-you">
              {t(account.kind === 'local' ? 'accServerRefused' : account.kind === 'devin' ? 'subsTokenRefused' : 'accKeyRefused')}
            </span>
          )}
        </span>
      </div>
      <div className="app-end">
        {account.needsSignIn && signsIn ? (
          <button type="button" className="btn btn-small" aria-label={fillTemplate(t('actionNamed'), { action: t('accNeedsSignIn'), name: account.label })} onClick={() => void signIn()}>
            {t('accNeedsSignIn')}
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-small btn-quiet"
            aria-expanded={showing === 'limits'}
            aria-controls={panelId}
            aria-label={fillTemplate(t('accLimitsNamed'), { name: account.label })}
            onClick={() => setShowing(showing === 'limits' ? null : 'limits')}
          >
            {t('accLimits')}
          </button>
        )}
        <RowMenu
          label={fillTemplate(t('moreFor'), { name: account.label })}
          mark={account.accountId}
          items={[
            { id: 'up', label: t('accMoveUp'), icon: 'down', flip: true, disabled: index === 0, run: () => onMove(index - 1) },
            { id: 'down', label: t('accMoveDown'), icon: 'down', disabled: index === count - 1, run: () => onMove(index + 1) },
            ...(account.needsSignIn && signsIn ? [{ id: 'limits', label: t('accLimits'), icon: 'edit' as const, run: () => setShowing('limits') }] : []),
            ...(signsIn && !account.needsSignIn
              ? [{ id: 'sign-in', label: t('accSignIn'), icon: 'external' as const, run: () => void signIn() }]
              : []),
            { id: 'remove', label: t('accRemove'), icon: 'trash', bad: true, run: () => setShowing('remove') },
          ]}
        />
      </div>
      {refused && (
        <div className="app-more account-refused">
          <p className="app-state">{t(account.kind === 'local' ? 'accServerRefusedHow' : account.kind === 'devin' ? 'accTokenRefusedHow' : 'accKeyRefusedHow')}</p>
          {account.kind !== 'local' && (
            <button
              type="button"
              className="btn btn-small"
              aria-label={fillTemplate(t('actionNamed'), { action: t(account.kind === 'devin' ? 'accGoToToken' : 'accGoToKey'), name: account.label })}
              onClick={() => (account.kind === 'devin' ? showTokenRow() : showKeyField(account.engine))}
            >
              {t(account.kind === 'devin' ? 'accGoToToken' : 'accGoToKey')}
            </button>
          )}
        </div>
      )}
      <div className="app-more account-use">
        {/* Nothing reported is not nothing used: without a figure there is no meter, only the sentence. */}
        {percent !== null && (
          <span
            className="bar account-bar"
            role="meter"
            style={fill}
            data-near={near || undefined}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(percent)}
            aria-valuetext={usageWords(t, account)}
            aria-label={fillTemplate(t('accMeterLabel'), { name: account.label })}
          >
            <span className="account-bar-limit" aria-hidden="true" />
          </span>
        )}
        <p className="account-usage">
          <span>{usageWords(t, account)}</span>
          <span>{fillTemplate(t('accSwitchesAt'), { percent: String(limit) })}</span>
        </p>
      </div>
      <div id={panelId} className="app-more account-limits" hidden={showing !== 'limits'}>
        {showing === 'limits' && (
          <>
            <div className="account-limit">
              <label className="field-label" htmlFor={limitId}>
                {fillTemplate(t('accSwitchAt'), { percent: String(limit) })}
              </label>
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
            {(usd || TOKEN_CAP_KINDS.includes(account.kind)) && (
              <form className="account-cap" onSubmit={(e) => void commitCap(e)}>
                <label className="field-label" htmlFor={capId}>
                  {t(usd ? 'accCapUsd' : 'accCapTokens')}
                </label>
                <input id={capId} className="field" inputMode="decimal" autoComplete="off" value={cap} onChange={(e) => setCap(e.target.value)} />
                <button type="submit" className="btn">
                  {t('accSaveCap')}
                </button>
              </form>
            )}
          </>
        )}
      </div>
      {showing === 'remove' && (
        <div
          className="app-more app-ask"
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            keep();
          }}
        >
          <button ref={confirm} type="button" className="btn btn-small btn-bad" onClick={() => void remove()}>
            {fillTemplate(t('accRemoveConfirm'), { name: account.label })}
          </button>
          <button type="button" className="btn btn-small" onClick={keep}>
            {t('accKeep')}
          </button>
        </div>
      )}
    </li>
  );
}
