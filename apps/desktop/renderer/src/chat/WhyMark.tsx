import { engineName } from '../bots/engineNames';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import type { ReplyWhy } from './chatState';

/** Why a reply came from another model or bot than the chat's own. */
export function WhyMark({ why }: { why: ReplyWhy }) {
  const t = useT();
  /** A name the person or a bot gave, kept apart from the sentence around it. */
  const own = `\u2068${why.detail}\u2069`;
  // For a backup: the engine that gave up, then main's code for it.
  const [engine = '', code] = why.detail.split(' ');
  const words = {
    backup: () => fillTemplate(t(code === 'RATE_LIMITED' ? 'chatWhyLimit' : code === 'AUTH_REQUIRED' ? 'chatWhySignIn' : 'chatWhyBackup'), { engine: engineName(engine) }),
    plan_full: () => fillTemplate(t('chatWhyPlanFull'), { engine: engineName(engine) }),
    short_message: () => fillTemplate(t('chatWhyShort'), { name: own }),
    room_match: () => fillTemplate(t('chatWhyRoom'), { words: own }),
    team: () => fillTemplate(t('chatWhyTeam'), { name: own }),
  };
  return <p className="reply-fallback">{words[why.code]()}</p>;
}
