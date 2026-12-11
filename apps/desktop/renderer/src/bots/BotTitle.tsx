/** A translated line with a bot's name in it ("Edit {name}"), the name isolated in its own direction. */
export function BotTitle({ template, name }: { template: string; name: string }) {
  const [before, after = ''] = template.split('{name}');
  return (
    <>
      {before}
      <bdi>{name}</bdi>
      {after}
    </>
  );
}
