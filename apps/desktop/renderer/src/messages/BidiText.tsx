import { segmentLine } from './bidi';

/** One line of text with its base direction set and every opposite run isolated. */
export function BidiText({ text, as: Tag = 'span' }: { text: string; as?: 'span' | 'p' | 'li' }) {
  const { base, parts } = segmentLine(text);
  return (
    <Tag dir={base} data-line="">
      {parts.map((p) =>
        p.dir ? (
          <bdi key={p.start} dir={p.dir}>
            {p.text}
          </bdi>
        ) : (
          p.text
        ),
      )}
    </Tag>
  );
}
