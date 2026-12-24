/** The words around a hit, with the words that were searched for marked. */
export function Snippet({ text, words }: { text: string; words: string }) {
  const at = text.toLowerCase().indexOf(words.trim().toLowerCase());
  if (words.trim() === '' || at < 0) return <>{text}</>;
  const end = at + words.trim().length;
  return (
    <>
      {text.slice(0, at)}
      <mark className="hit-mark">{text.slice(at, end)}</mark>
      {text.slice(end)}
    </>
  );
}
