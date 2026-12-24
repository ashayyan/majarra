import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';

/** The way to a first bot, from a page that needs one. */
export function AddBotButton({ onPress }: { onPress: () => void }) {
  const t = useT();
  return (
    <button type="button" className="btn" onClick={onPress}>
      <LineIcon name="plus" size={16} />
      {t('roomAddBot')}
    </button>
  );
}
