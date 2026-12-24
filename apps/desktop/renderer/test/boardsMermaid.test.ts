import { describe, expect, it } from 'vitest';
import { boardDiagramSchema } from '../../../../packages/shared/src/board';
import { diagramToMermaid } from '../src/boards/exportText';
import { readMermaid } from '../src/boards/mermaid';
import type { Diagram, DiagramLink } from '../src/boards/types';

const read = (text: string) => {
  const out = readMermaid(text);
  if (!out.ok) throw new Error(out.problem);
  // Whatever the parser gives, main takes.
  expect(boardDiagramSchema.parse(out.diagram)).toEqual(out.diagram);
  return out;
};
const HEADS = { end: '>', both: '<>', none: '' };
const LINES = { solid: '-', dashed: '.', thick: '=' };
const linkText = (l: DiagramLink) => `${l.from} ${LINES[l.line]}${HEADS[l.arrow]} ${l.to}${l.label === undefined ? '' : ` "${l.label}"`}`;
/** "id shape label @group" for each box, "from line to label" for each link. */
const drawing = (d: Diagram) => [
  ...d.nodes.map((n) => `${n.id} ${n.shape} ${n.label}${n.group === undefined ? '' : ` @${n.group}`}`),
  ...d.links.map(linkText),
];

const SNIPPETS: [name: string, text: string, drawn: string[]][] = [
  ['two boxes', 'graph TD\nA --> B', ['A box A', 'B box B', 'A -> B']],
  ['labels in every usual shape', 'flowchart TD\na[Box]\nb(Round)\nc([Pill])\nd{Choice}\ne((Circle))\nf[(Store)]\ng[[Sub]]\nh{{Six}}\ni>Flag]\nj[/Lean/]\nk[\\Back\\]\nl[/Top\\]\nm(((Double)))', ['a box Box', 'b round Round', 'c round Pill', 'd decision Choice', 'e circle Circle', 'f store Store', 'g box Sub', 'h box Six', 'i box Flag', 'j box Lean', 'k box Back', 'l box Top', 'm circle Double']],
  ['quoted labels keep their marks', 'graph TD\nA["Pay (now) [or] later; -->"]', ['A box Pay (now) [or] later; -->']],
  ['a path in a label', 'graph TD\nA[/pricing] --> B[Check credentials]', ['A box /pricing', 'B box Check credentials', 'A -> B']],
  ['a chain', 'graph LR\nA --> B --> C', ['A box A', 'B box B', 'C box C', 'A -> B', 'B -> C']],
  ['several at once', 'graph TD\nA & B --> C & D', ['A box A', 'B box B', 'C box C', 'D box D', 'A -> C', 'A -> D', 'B -> C', 'B -> D']],
  ['every line', 'graph TD\nA --- B\nA -.-> C\nA ==> D\nA <--> E\nA -.- F\nA === G\nA <-.-> H\nA <==> I', ['A box A', 'B box B', 'C box C', 'D box D', 'E box E', 'F box F', 'G box G', 'H box H', 'I box I', 'A - B', 'A .> C', 'A => D', 'A -<> E', 'A . F', 'A = G', 'A .<> H', 'A =<> I']],
  ['longer lines', 'graph TD\nA ----> B\nA -...-> C\nA ====> D\nA ----- E', ['A box A', 'B box B', 'C box C', 'D box D', 'E box E', 'A -> B', 'A .> C', 'A => D', 'A - E']],
  ['a link label between bars', 'graph TD\nA -->|Yes| B\nA ---|"No, never"| C', ['A box A', 'B box B', 'C box C', 'A -> B "Yes"', 'A - C "No, never"']],
  ['a link label in the line', 'graph TD\nA -- Yes --> B\nA -. maybe .-> C\nA == sure ==> D\nA -- plain --- E\nA -- "a -- b" --> F', ['A box A', 'B box B', 'C box C', 'D box D', 'E box E', 'F box F', 'A -> B "Yes"', 'A .> C "maybe"', 'A => D "sure"', 'A - E "plain"', 'A -> F "a -- b"']],
  ['no spaces', 'graph TD;A[One]-->B{Two};B--no-->C;B---D;', ['A box One', 'B decision Two', 'C box C', 'D box D', 'A -> B', 'B -> C "no"', 'B - D']],
  ['other link ends', 'graph TD\nA --o B\nA --x C\nA o--o D\nA x--x E', ['A box A', 'B box B', 'C box C', 'D box D', 'E box E', 'A -> B', 'A -> C', 'A -<> D', 'A -<> E']],
  ['a subgraph', 'graph TD\nsubgraph one [Shop front]\nA --> B\nend\nB --> C', ['A box A @Shop front', 'B box B @Shop front', 'C box C', 'A -> B', 'B -> C']],
  ['subgraphs inside each other', 'graph TD\nsubgraph Outer\nA\nsubgraph "In here"\ndirection LR\nB\nend\nC\nend\nD', ['A box A @Outer', 'B box B @In here', 'C box C @Outer', 'D box D']],
  ['a link to a subgraph', 'graph TD\nsubgraph api [The API]\nA\nend\nB --> api', ['A box A @The API', 'B box B', 'api box The API', 'B -> api']],
  ['comments', '%% first\ngraph TD %% here\nA --> B %% and here\n%% last', ['A box A', 'B box B', 'A -> B']],
  ['a directive first', '%%{init: {"theme": "dark",\n "x": 1}}%%\ngraph TD\nA', ['A box A']],
  ['breaks and markup in labels', 'graph TD\nA["One<br>two<br/>three"] --> B["<b>Bold</b> and <i>slanted</i>"]\nC["`**md** text`"]', ['A box One two three', 'B box Bold and slanted', 'C box **md** text', 'A -> B']],
  ['written-out characters', 'graph TD\nA["Say #quot;hi#quot; &amp; #35;1 &lt;now&gt;"]', ['A box Say "hi" & #1 <now>']],
  ['a label given later', 'graph TD\nA --> B\nB[Second]\nA(First)', ['A round First', 'B box Second', 'A -> B']],
  ['a loop and a box to itself', 'graph TD\nA --> B --> A\nA --> A', ['A box A', 'B box B', 'A -> B', 'B -> A', 'A -> A']],
  ['ids with a dash, a dot and other letters', 'graph TD\npay-now --> v1.2 --> متجر', ['pay-now box pay-now', 'v1_2 box v1.2', 'n3 box متجر', 'pay-now -> v1_2', 'v1_2 -> n3']],
  ['ids that would meet', 'graph TD\na.b --> a_b --> a:b', ['a_b box a.b', 'a_b_2 box a_b', 'a_b_3 box a:b', 'a_b -> a_b_2', 'a_b_2 -> a_b_3']],
  ['a line that goes on after its link', 'graph TD\nA -->\nB', ['A box A', 'B box B', 'A -> B']],
  ['Windows line ends and indents', 'graph TD\r\n    A --> B\r\n\r\n    B --> C\r\n', ['A box A', 'B box B', 'C box C', 'A -> B', 'B -> C']],
];

describe('readMermaid', () => {
  it.each(SNIPPETS)('%s', (_name, text, drawn) => {
    expect(drawing(read(text).diagram)).toEqual(drawn);
  });

  it('reads the direction: up reads as down and left as right, with the links as they were', () => {
    const way = (header: string) => read(`${header}\nA --> B`).diagram;
    expect(['graph', 'graph TD', 'graph TB', 'flowchart BT'].map((h) => way(h).direction)).toEqual(['down', 'down', 'down', 'down']);
    expect(['graph LR', 'flowchart RL'].map((h) => way(h).direction)).toEqual(['right', 'right']);
    expect(way('flowchart BT').links).toEqual([{ from: 'A', to: 'B', line: 'solid', arrow: 'end' }]);
  });

  it('takes its title from the front matter', () => {
    expect(read('---\ntitle: "How an order moves"\nconfig:\n  theme: dark\n---\nflowchart LR\nA').title).toBe('How an order moves');
    expect(read('graph TD\nA').title).toBe('');
  });

  it('click, style and HTML in labels never reach the diagram', () => {
    const text = [
      'graph TD',
      'A["<img src=x onerror=alert(1)>Pay<script>"]:::hot --> B',
      'click A "javascript:alert(1);B" "tip"',
      'click B call steal()',
      'style A fill:#f00;',
      'classDef hot fill:#f00,stroke:url(https://evil.example/x)',
      'class A,B hot;C --> A',
      'linkStyle 0 stroke:red',
    ].join('\n');
    const out = read(text);
    expect(drawing(out.diagram)).toEqual(['A box Pay', 'B box B', 'C box C', 'A -> B', 'C -> A']);
    expect(out.dropped).toBe(7);
    expect(JSON.stringify(out.diagram)).not.toMatch(/javascript|onerror|script|evil|#f00|steal/);
  });

  it('a sequence diagram answers kind', () => {
    for (const text of ['sequenceDiagram\nAlice->>Bob: Hi', 'pie title Pets\n"Dogs": 3', 'gantt', 'graphics', 'Just words']) expect(readMermaid(text)).toEqual({ ok: false, problem: 'kind' });
  });

  it('says when there is nothing to draw, or a line it cannot read', () => {
    for (const text of ['', '  \n ', '%% note', 'graph TD', 'graph TD\n%% note\nstyle A fill:red']) expect(readMermaid(text)).toEqual({ ok: false, problem: 'empty' });
    for (const text of ['graph TD\nA[Pay', 'graph TD\nA -->', 'graph TD\nA -> B', 'graph TD\nA B', 'graph TD\nA["Pay] --> B', 'graph TD\n--> B', 'graph TD\nA -- yes B', 'graph TD\nA(One (two))']) {
      expect(readMermaid(text), text).toEqual({ ok: false, problem: 'shape' });
    }
  });

  it('more than 200 boxes, 400 links or a very long text is too large', () => {
    const boxes = (n: number) => Array.from({ length: n }, (_, i) => `n${String(i)}`);
    expect(read(`graph TD\n${boxes(200).join('\n')}`).diagram.nodes).toHaveLength(200);
    expect(readMermaid(`graph TD\n${boxes(500).join('\n')}`)).toEqual({ ok: false, problem: 'too_large' });
    expect(readMermaid(`graph TD\n${boxes(100).join(' & ')} --> ${boxes(100).join(' & ')}`)).toEqual({ ok: false, problem: 'too_large' });
    expect(readMermaid(`graph TD\nA["${'x'.repeat(200_000)}"]`)).toEqual({ ok: false, problem: 'too_large' });
  });

  it('cuts a long label, group and link label to what main takes', () => {
    const long = 'word '.repeat(60);
    const { diagram } = read(`graph TD\nsubgraph g ["${long}"]\nA["${long}"] -->|${long}| B\nend`);
    expect(diagram.nodes[0]?.label.length).toBeLessThanOrEqual(120);
    expect(diagram.nodes[0]?.group?.length).toBeLessThanOrEqual(60);
    expect(diagram.links[0]?.label?.length).toBeLessThanOrEqual(80);
  });

  it('never hangs on text made to be slow', () => {
    const start = performance.now();
    for (const piece of ['A[', 'A["', 'A -- ', '<', '<<b', 'A & ', '((', '-', '%%{', 'subgraph x\n', '[/', '#', 'A{{', '"', '---\n', 'A-', 'A-.']) {
      const body = piece.repeat(Math.floor(90_000 / piece.length));
      readMermaid(`graph TD\n${body}`);
      readMermaid(`graph TD\nA["${body}"]`);
      readMermaid(body);
    }
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe('diagramToMermaid', () => {
  it('writes text that reads back as the same diagram', () => {
    const diagram: Diagram = {
      kind: 'diagram',
      direction: 'right',
      nodes: [
        { id: 'order', label: 'Order "now" & <b>go</b> #1 `x`', shape: 'round', group: 'Shop [front]' },
        { id: 'paid', label: 'Paid?', shape: 'decision', group: 'Shop [front]' },
        { id: 'log', label: '', shape: 'store' },
        { id: 'ship', label: 'Ship; --> %% "', shape: 'box' },
        { id: 'done', label: 'Done', shape: 'circle' },
      ],
      links: [
        { from: 'order', to: 'paid', line: 'solid', arrow: 'end' },
        { from: 'paid', to: 'ship', label: 'Yes | "sure"', line: 'thick', arrow: 'end' },
        { from: 'paid', to: 'log', line: 'dashed', arrow: 'both' },
        { from: 'ship', to: 'done', line: 'solid', arrow: 'none' },
        { from: 'ship', to: 'done', line: 'dashed', arrow: 'none', label: 'x' },
        { from: 'log', to: 'log', line: 'thick', arrow: 'none' },
      ],
    };
    const text = diagramToMermaid(diagram);
    expect(text.startsWith('flowchart LR\n')).toBe(true);
    expect(read(text).diagram).toEqual(diagram);
  });

  it('gives a box another id where Mermaid would trip over its own', () => {
    const ids = ['end', 'a-b', 'style', 'b1', '-x', '1'];
    const diagram: Diagram = { kind: 'diagram', direction: 'down', nodes: ids.map((id) => ({ id, label: id, shape: 'box' })), links: [{ from: 'end', to: 'a-b', line: 'solid', arrow: 'end' }] };
    const back = read(diagramToMermaid(diagram)).diagram;
    expect(back.nodes.map((n) => n.label)).toEqual(ids);
    expect(new Set(back.nodes.map((n) => n.id)).size).toBe(ids.length);
    expect([back.links[0]?.from, back.links[0]?.to]).toEqual([back.nodes[0]?.id, back.nodes[1]?.id]);
  });
});
