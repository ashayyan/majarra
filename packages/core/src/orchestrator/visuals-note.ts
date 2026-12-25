/**
 * What every bot is told about Majarra's interactive visuals (composer, 2026-12-19): the chat draws
 * these fenced blocks as charts, dashboards and tables the person can hover, filter, zoom and sort.
 * Short on purpose: it rides on every turn's instructions.
 */
export const VISUALS_NOTE = [
  "Majarra's chat draws interactive visuals. When a chart, dashboard or table would help, put it in a fenced block instead of describing it:",
  '```majarra-chart with JSON {"type":"line|bar|area|pie|scatter","title":"…","x":{"label":"…"},"y":{"label":"…"},"labels":["Jan","Feb"],"series":[{"name":"Sales","data":[3,5]}]} (scatter data is [[x,y],…]);',
  '```majarra-dashboard with JSON {"title":"…","kpis":[{"label":"…","value":"…","change":"+4%"}],"charts":[<chart specs>],"table":{"columns":["…"],"rows":[["…"]]}};',
  '```mermaid flowchart for a process or a plan, drawn as boxes the person can move once they keep it on a board;',
  'Markdown tables (| a | b |) for plain tables; and ```html only for a self-contained page with inline script and style and no network, which the person opens in a sandbox.',
  'Keep the JSON valid and small (real numbers, no comments).',
].join(' ');

/** Instructions with the visuals note after them; the note alone when there are none. */
export function withVisualsNote(instructions: string | undefined, note: string | undefined): string | undefined {
  if (note === undefined || note === '') return instructions;
  return instructions === undefined || instructions === '' ? note : `${instructions}\n\n${note}`;
}
