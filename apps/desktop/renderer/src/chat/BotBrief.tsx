import { useT } from '../i18n';
import { fillTemplate } from '../galaxy/model';
import { LineIcon } from '../icons/LineIcon';
import type { BotTurn } from './chatText';

function Fold({ line, text, quiet }: { line: string; text: string; quiet?: true }) {
  return (
    <details className="chat-brief" data-quiet={quiet}>
      <summary>
        <LineIcon name="chevron" size={14} className="setup-fold-mark" />
        <span dir="auto">{line}</span>
      </summary>
      <pre dir="auto" tabIndex={0}>
        {text}
      </pre>
    </details>
  );
}

/** What a message that Majarra, a team or another bot wrote for this bot was, in one line. */
export function BotBrief({ turn, text }: { turn: BotTurn | null; text: string }) {
  const t = useT();
  const line = (): string => {
    if (turn?.kind === 'go_on') return t('chatBriefGoOn');
    if (turn?.kind === 'refresh') return t('chatBriefRefresh');
    if (turn?.kind !== 'job' || turn.team === null) return t('chatBriefBot');
    return turn.role === null ? fillTemplate(t('chatBriefPart'), { team: turn.team }) : fillTemplate(t('chatBriefRole'), { team: turn.team, role: turn.role });
  };
  return <Fold line={line()} text={text} />;
}

/** The files and other text that went with a message, under the person's own words. */
export function SentAlong({ from, text }: { from: string; text: string }) {
  const t = useT();
  return <Fold line={fillTemplate(t('chatSentAlong'), { name: from })} text={text} quiet />;
}
