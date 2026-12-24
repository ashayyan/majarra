import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import type { ChatMessage } from '../chat/chatState';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { dayAndClock } from '../i18n/clock';
import { safeHref } from '../messages/markdown';
import type { Source } from './api';
import { citedIn } from './cited';
import { useSources } from './sources';
import './models.css';

export interface SourceListProps {
  bridge: MajarraBridge;
  threadId: string;
  message: ChatMessage;
}

const RESEARCH_TOOL = /(?:^|__)web_research__(?:search|read_pages)$/;
/** As many as show before the rest is asked for. */
const FIRST = 4;

/** Under a reply that names pages: which they are, where they come from and when they were read. */
export function SourceList(props: SourceListProps) {
  const cited = useMemo(() => citedIn(props.message.text), [props.message.text]);
  const researched = props.message.tools?.some((tool) => RESEARCH_TOOL.test(tool.name)) === true;
  return (cited.length > 0 || researched) && <Pages {...props} cited={cited} researched={researched} />;
}

function Pages({ bridge, threadId, cited, researched }: SourceListProps & { cited: readonly number[]; researched: boolean }) {
  const t = useT();
  const titleId = useId();
  const list = useRef<HTMLOListElement>(null);
  const [all, setAll] = useState(false);
  const found = useSources(bridge, threadId, cited);
  useLayoutEffect(() => {
    if (all) list.current?.children[FIRST]?.querySelector('a')?.focus();
  }, [all]);
  if (!found) return null;
  const pages = cited.flatMap((n) => found.get(n) ?? []);
  if (pages.length === 0) return researched && <p className="source-note">{t('modelSourcesNone')}</p>;
  const shown = all || pages.length <= FIRST + 1 ? pages : pages.slice(0, FIRST);
  return (
    <div className="sources">
      <p id={titleId} className="sources-title">
        {t('modelSourcesTitle')}
      </p>
      <ol ref={list} className="sources-list" aria-labelledby={titleId}>
        {shown.map((source) => (
          <Page key={source.n} source={source} />
        ))}
      </ol>
      {shown.length < pages.length && (
        <button type="button" className="btn btn-quiet btn-small" onClick={() => setAll(true)}>
          {fillTemplate(t('modelSourcesMore'), { n: String(pages.length - shown.length) })}
        </button>
      )}
    </div>
  );
}

function Page({ source }: { source: Source }) {
  const t = useT();
  const href = safeHref(source.url);
  return (
    <li className="source">
      <span className="source-n">{source.n}</span>
      <span className="source-words">
        {href ? (
          <a className="source-title" href={href} target="_blank" rel="noreferrer noopener" title={source.url}>
            {source.title}
          </a>
        ) : (
          <span className="source-title">{source.title}</span>
        )}
        <span className="source-from">
          <span>{source.site}</span> <span>{fillTemplate(t('modelSourceRead'), { time: dayAndClock(source.readAt) })}</span>
        </span>
      </span>
    </li>
  );
}
