import { useT } from '../i18n';

/** Main found a password or a key in words that were about to go: the person takes it out, or sends them as they are. */
export function SecretHeld({ onAsIs }: { onAsIs: () => void }) {
  const t = useT();
  return (
    <div role="alert" className="chat-held">
      <p>{t('chatSecretHeld')}</p>
      <button type="button" className="btn btn-small" onClick={onAsIs}>
        {t('chatSecretAsIs')}
      </button>
    </div>
  );
}
