import { useMemo } from 'react';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { pluralKey } from '../i18n/plural';
import { useMessageTools } from '../messages/messageTools';
import { DiagramEditor } from './DiagramEditor';
import { tilesFrom } from './fromVisual';
import { readMermaid, type MermaidProblem } from './mermaid';
import type { Positions } from './types';
import '../viz/viz.css';

const PROBLEM_KEYS: Readonly<Record<MermaidProblem, MessageKey>> = {
  kind: 'boardMermaidKind',
  shape: 'boardMermaidShape',
  empty: 'boardMermaidEmpty',
  too_large: 'boardMermaidTooLarge',
};
const UNMOVED: Positions = {};

/**
 * A finished Mermaid block of a reply, drawn as a diagram to look at, zoom and keep. It is changed on
 * a board: a long chat lets go of its old messages, and what was moved here would be lost.
 */
export function DiagramBlock({ code }: { code: string }) {
  const t = useT();
  const { keep } = useMessageTools();
  const read = useMemo(() => readMermaid(code), [code]);
  const tiles = useMemo(() => (read.ok ? tilesFrom('mermaid', read) : []), [read]);
  if (!read.ok)
    return (
      <div className="viz-fallback">
        <p className="viz-help" role="note">
          {t(PROBLEM_KEYS[read.problem])}
        </p>
        <pre tabIndex={0}>
          <code>{code}</code>
        </pre>
      </div>
    );
  return (
    <figure className="viz-view">
      <div className="viz-head">
        <figcaption className="viz-title" dir="auto">
          {read.title || t('boardKindDiagram')}
        </figcaption>
        <div className="viz-actions">{keep?.(tiles)}</div>
      </div>
      <div className="dg-in-reply">
        <DiagramEditor diagram={read.diagram} at={UNMOVED} name={read.title || t('boardKindDiagram')} />
      </div>
      {read.dropped > 0 && <p className="viz-help">{fillTemplate(t(pluralKey(read.dropped, { one: 'boardMermaidDroppedOne', other: 'boardMermaidDropped' })), { n: String(read.dropped) })}</p>}
    </figure>
  );
}
