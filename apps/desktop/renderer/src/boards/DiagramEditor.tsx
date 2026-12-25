import { useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { pluralKey } from '../i18n/plural';
import { onDiagramKey } from './diagramKeys';
import { changed, connected, freshId, isFull, lineUp, linkChanged, linkNamed, named, placesOf, withBox, without, withoutLink, type Guide } from './diagramEdit';
import { DiagramAsText, DiagramBox, DiagramLinks, DiagramTools, LinePicker, ShapePicker, type DiagramTool } from './DiagramParts';
import { followPointer } from './followPointer';
import { boxAt, layoutDiagram, linkLines, nearestBox, type Box, type LinkLine } from './layout';
import { LINK_LABEL_MAX, NODES_MAX, NODE_LABEL_MAX, type Diagram, type DiagramNode, type Positions } from './types';
import { PAD, useCamera } from './useCamera';
import './diagram.css';

/** One step the person made. `rev` is the content it was made on, when it changes the content. */
export interface DiagramChange {
  diagram?: Diagram;
  at?: Positions;
  rev?: number;
}

interface DiagramEditorProps {
  diagram: Diagram;
  at: Positions;
  /** Which content this is, so a change made on an older one is told apart. */
  rev?: number;
  /** What the diagram is called. */
  name: string;
  /** Left out where the diagram is only to look at. */
  onChange?: ((change: DiagramChange) => void) | undefined;
  /** It has the main surface to itself: the wheel moves it, and its tools always show. */
  full?: boolean;
  /** Offers the diagram as text under it, where there is room. */
  asText?: boolean;
}

type Point = { x: number; y: number };
/** A box that is new, or a link or box that is there, while its words are written. */
type Writing = { box: string; draft?: { diagram: Diagram; at: Positions } } | { link: number };
/** A link on its way. From the keyboard it has no end point, only the box it goes to. */
type Linking = { from: string; to: string | null; end: Point | null };

/** Keyboard moves within this time are one step. */
const REST_MS = 600;
/** The room the tools take at the foot of the canvas. */
const TOOLS_HEIGHT = 60;
/** The room the zoom takes under a diagram to look at, so it lies over no box. */
const LOOK_FOOT = 48;
/** How tall a diagram to look at is, at the least and at the most. */
const LOOK_MIN = 160;
const LOOK_MAX = 460;
const SIDES = ['top', 'right', 'bottom', 'left'] as const;
const NONE: ReadonlySet<string> = new Set();

const sideOf = (b: Box, side: (typeof SIDES)[number]): Point => ({
  x: b.x + (side === 'left' ? 0 : side === 'right' ? b.w : b.w / 2),
  y: b.y + (side === 'top' ? 0 : side === 'bottom' ? b.h : b.h / 2),
});
const shifted = (boxes: Map<string, Box>, ids: ReadonlySet<string>, { x, y }: Point): Map<string, Box> =>
  x === 0 && y === 0 ? boxes : new Map([...boxes].map(([id, b]) => [id, ids.has(id) ? { ...b, x: b.x + x, y: b.y + y } : b]));

/**
 * A diagram the person changes in place: boxes are buttons that are dragged, linked, renamed and
 * removed, by the pointer or by the keyboard. Each thing done is one `onChange`. While something is
 * held or written, a new version from outside waits.
 */
export function DiagramEditor({ diagram: newest, at: newestAt, rev, name, onChange, full = false, asText = true }: DiagramEditorProps): ReactNode {
  const t = useT();
  const headId = useId();
  const canvas = useRef<HTMLDivElement>(null);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(NONE);
  const [chosenLink, setChosenLink] = useState<number | null>(null);
  /** The box the keys start from, and the one Tab stops at. */
  const [current, setCurrent] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [drag, setDrag] = useState<(Point & { guides: Guide[] }) | null>(null);
  const [nudge, setNudge] = useState<Point | null>(null);
  const [linking, setLinking] = useState<Linking | null>(null);
  const [writing, setWriting] = useState<Writing | null>(null);
  const [marquee, setMarquee] = useState<{ from: Point; to: Point } | null>(null);
  const [picking, setPicking] = useState(false);
  const [said, setSaid] = useState('');
  /** What takes the focus once it is drawn. */
  const focusOn = useRef<{ box: string } | { link: number } | 'canvas' | null>(null);
  const byPointer = useRef(false);

  const busy = drag !== null || nudge !== null || linking !== null || writing !== null;
  const [shown, setShown] = useState({ diagram: newest, at: newestAt, rev });
  if (!busy && (shown.diagram !== newest || shown.at !== newestAt || shown.rev !== rev)) {
    setShown({ diagram: newest, at: newestAt, rev });
    // A link is known by its place in the list, and a new list may have another one there.
    if (shown.diagram.links.length !== newest.links.length) setChosenLink(null);
  }
  const draft = writing && 'box' in writing ? writing.draft : undefined;
  const { diagram, at } = draft ?? shown;

  const layout = useMemo(() => layoutDiagram(diagram, at), [diagram, at]);
  const off = drag ?? nudge ?? { x: 0, y: 0 };
  const boxes = useMemo(() => shifted(layout.boxes, chosen, { x: off.x, y: off.y }), [layout, chosen, off.x, off.y]);
  const lines = useMemo(() => linkLines(diagram, boxes), [diagram, boxes]);
  const view = useCamera(canvas, layout, { full, foot: onChange ? TOOLS_HEIGHT : LOOK_FOOT });
  const { camera } = view;

  const nodes = useMemo(() => new Map(diagram.nodes.map((n) => [n.id, n])), [diagram]);
  const labelOf = (id: string): string => nodes.get(id)?.label ?? '';
  const stop = current !== null && nodes.has(current) ? current : (diagram.nodes[0]?.id ?? null);
  const names = useMemo(() => {
    const out = new Map<string, number>();
    const into = new Map<string, number>();
    for (const l of diagram.links) {
      out.set(l.from, (out.get(l.from) ?? 0) + 1);
      into.set(l.to, (into.get(l.to) ?? 0) + 1);
    }
    return new Map(
      diagram.nodes.map((n) => {
        const [o, i] = [out.get(n.id) ?? 0, into.get(n.id) ?? 0];
        const words = [n.label, n.group, fillTemplate(t(pluralKey(o, { one: 'boardLinksOutOne', other: 'boardLinksOut' })), { n: String(o) }), fillTemplate(t('boardLinksIn'), { n: String(i) })];
        return [n.id, words.filter(Boolean).join(', ')];
      }),
    );
  }, [diagram, t]);
  const linkNames = useMemo(
    () => lines.map(({ link: { from, to, label } }) => fillTemplate(t(label === undefined ? 'boardLink' : 'boardLinkNamed'), { from: nodes.get(from)?.label ?? '', to: nodes.get(to)?.label ?? '', label: label ?? '' })),
    [lines, nodes, t],
  );
  const say = (key: Parameters<typeof t>[0], values: Record<string, string> = {}) => setSaid(fillTemplate(t(key), values));
  const nameOf = (ids: ReadonlySet<string>) => (ids.size === 1 ? labelOf([...ids][0] ?? '') : fillTemplate(t('boardBoxes'), { n: String(ids.size) }));

  useLayoutEffect(() => {
    const to = focusOn.current;
    if (to === null) return;
    focusOn.current = null;
    const el = to === 'canvas' ? canvas.current : canvas.current?.querySelector<HTMLElement>('box' in to ? `[data-box="${CSS.escape(to.box)}"]` : `[data-link="${String(to.link)}"]`);
    el?.focus({ preventScroll: true });
  });

  /** The boxes stay where they are when the content under them changes. */
  const keep = (next: Diagram, places: Positions = placesOf(boxes)) => {
    view.hold();
    const left = new Set(next.nodes.map((n) => n.id));
    onChange?.({ diagram: next, at: Object.fromEntries(Object.entries(places).filter(([id]) => left.has(id))), ...(shown.rev !== undefined && { rev: shown.rev }) });
  };
  const moveBy = (by: Point) => {
    if (by.x === 0 && by.y === 0) return;
    onChange?.({ at: placesOf(shifted(layout.boxes, chosen, by)) });
    say('boardSaidMoved', { name: nameOf(chosen) });
  };
  const endNudge = () => {
    if (!nudge) return;
    moveBy(nudge);
    setNudge(null);
  };
  const onRest = useEffectEvent(endNudge);
  useEffect(() => {
    if (!nudge) return;
    const timer = setTimeout(() => onRest(), REST_MS);
    return () => clearTimeout(timer);
  }, [nudge]);
  // Moves that still wait to be saved are saved when the editor closes.
  useEffect(() => () => onRest(), []);

  const choose = (ids: Iterable<string>, link: number | null = null) => {
    const next = new Set(ids);
    setChosen(next);
    setChosenLink(link);
    setPicking(false);
    const first = [...next][0];
    if (first !== undefined) setCurrent(first);
  };

  // ---------- What the person can do ----------

  const add = (how: { at?: Point; link?: { from: string } } = {}) => {
    endNudge();
    if (isFull(diagram)) return say('boardDiagramFull', { n: String(NODES_MAX) });
    const node: DiagramNode = { id: freshId(diagram), label: t('boardNewBox'), shape: 'box' };
    const by = [...chosen][0];
    const next = withBox(diagram, boxes, node, {
      by,
      at: how.at,
      ...(how.link && { link: { from: how.link.from, to: node.id, line: 'solid', arrow: 'end' } }),
    });
    choose([node.id]);
    const box = layoutDiagram(next.diagram, next.at).boxes.get(node.id);
    if (box) view.reveal(box, true);
    setWriting({ box: node.id, draft: next });
  };
  const write = () => {
    endNudge();
    const id = [...chosen][0];
    if (chosenLink !== null) {
      const line = lines[chosenLink];
      if (line) view.reveal({ x: line.x - 60, y: line.y - 16, w: 120, h: 32 }, true);
      setWriting({ link: chosenLink });
    } else if (chosen.size === 1 && id !== undefined) {
      const box = boxes.get(id);
      if (box) view.reveal(box, true);
      setWriting({ box: id });
    }
  };
  const endWriting = (text: string | null) => {
    if (!writing) return;
    setWriting(null);
    if ('link' in writing) {
      focusOn.current = { link: writing.link };
      const link = diagram.links[writing.link];
      if (text !== null && link && text.trim() !== (link.label ?? '')) keep(linkNamed(diagram, writing.link, text));
      return;
    }
    focusOn.current = { box: writing.box };
    const label = text?.trim() ?? '';
    if (writing.draft) {
      keep(label === '' ? writing.draft.diagram : named(writing.draft.diagram, writing.box, label), writing.draft.at);
      say('boardSaidAdded', { name: label || t('boardNewBox') });
    } else if (label !== '' && label !== labelOf(writing.box)) keep(named(diagram, writing.box, label));
  };
  const link = (from: string, to: string) => {
    if (from === to) return;
    const next = connected(diagram, from, to);
    say(next ? 'boardSaidLinked' : 'boardSaidDoubled', { from: labelOf(from), to: labelOf(to) });
    if (next) keep(next);
  };
  const remove = () => {
    endNudge();
    if (chosenLink !== null) {
      const gone = diagram.links[chosenLink];
      say('boardSaidRemoved', { name: linkNames[chosenLink] ?? '' });
      keep(withoutLink(diagram, chosenLink));
      setChosenLink(null);
      if (gone) focusOn.current = { box: gone.from };
      return;
    }
    if (chosen.size === 0) return;
    say('boardSaidRemoved', { name: nameOf(chosen) });
    const [first = ''] = chosen;
    const left = without(diagram, chosen);
    const near = (['ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight'] as const).map((key) => nearestBox(new Map([...boxes].filter(([id]) => id === first || !chosen.has(id))), first, key)).find((id) => id !== null);
    keep(left);
    choose([]);
    focusOn.current = near == null ? 'canvas' : { box: near };
  };
  const startLink = () => {
    endNudge();
    const from = [...chosen][0];
    if (chosen.size !== 1 || from === undefined) return;
    setLinking({ from, to: null, end: null });
    focusOn.current = { box: from };
    say('boardConnectHow');
  };
  const finishLink = (to = linking?.to ?? null) => {
    if (!linking) return false;
    setLinking(null);
    if (to !== null) link(linking.from, to);
    return true;
  };
  const go = (key: Parameters<typeof nearestBox>[2]) => {
    const from = linking?.to ?? linking?.from ?? stop;
    const to = from === null ? null : nearestBox(boxes, from, key);
    if (to === null) return;
    const box = boxes.get(to);
    if (box) view.reveal(box);
    if (linking) {
      setLinking({ ...linking, to });
      return say('boardConnectTo', { name: labelOf(to) });
    }
    endNudge();
    choose([to]);
    focusOn.current = { box: to };
  };
  const nextLink = () => {
    const own = diagram.links.flatMap((l, i) => (l.from === stop || l.to === stop ? [i] : []));
    const next = own.find((i) => chosenLink !== null && i > chosenLink) ?? own[0];
    if (next === undefined) return;
    setChosen(NONE);
    setChosenLink(next);
    setPicking(false);
    focusOn.current = { link: next };
  };
  const leave = () => {
    if (linking) setLinking(null);
    else if (picking) setPicking(false);
    else if (nudge) setNudge(null);
    else if (chosen.size > 0 || chosenLink !== null) choose([]);
    else return false;
    return true;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    onDiagramKey(e, {
      go,
      zoom: (to) => (to === 'in' ? view.zoomIn() : to === 'out' ? view.zoomOut() : view.fit()),
      nextLink,
      leave,
      ...(onChange && {
        edit: {
          move: (dx, dy) => {
            if (chosen.size === 0) return;
            view.hold();
            setNudge((now) => ({ x: (now?.x ?? 0) + dx, y: (now?.y ?? 0) + dy }));
          },
          add,
          connect: startLink,
          finishLink,
          rename: write,
          remove,
          chooseAll: () => choose(diagram.nodes.map((n) => n.id)),
        },
      }),
    });
  };

  // ---------- The pointer ----------

  const onBoxDown = (e: ReactPointerEvent, id: string) => {
    if (linking && !linking.end) {
      finishLink(id);
      return;
    }
    endNudge();
    const ids = chosen.has(id) ? chosen : new Set(e.shiftKey ? [...chosen, id] : [id]);
    const extra = e.shiftKey;
    if (!extra) choose(chosen.has(id) ? [id, ...chosen] : [id]);
    const onPress = () => choose(extra ? (chosen.has(id) ? [...chosen].filter((c) => c !== id) : [id, ...chosen]) : [id]);
    if (!onChange) return followPointer(e, { onMove: () => {}, onDrop: () => {}, onCancel: () => {}, onPress });
    const start = { x: e.clientX, y: e.clientY };
    const own = boxes.get(id);
    const others = [...boxes].filter(([other]) => !ids.has(other)).map(([, b]) => b);
    const moved = (to: PointerEvent): Point & { guides: Guide[] } => {
      const by = { x: (to.clientX - start.x) / camera.z, y: (to.clientY - start.y) / camera.z };
      if (!own || to.ctrlKey) return { ...by, guides: [] };
      const snap = lineUp({ ...own, x: own.x + by.x, y: own.y + by.y }, others, camera.z);
      return { x: by.x + snap.by.x, y: by.y + snap.by.y, guides: snap.guides };
    };
    view.hold();
    followPointer(e, {
      onMove: (to) => {
        if (!chosen.has(id) && extra) choose(ids);
        setDrag(moved(to));
      },
      onDrop: (to) => {
        const by = moved(to);
        setDrag(null);
        onChange({ at: placesOf(shifted(layout.boxes, ids, by)) });
        say('boardSaidMoved', { name: nameOf(ids) });
      },
      onCancel: () => setDrag(null),
      onPress,
    });
  };
  const onDotDown = (e: ReactPointerEvent, from: string) => {
    const read = (to: PointerEvent) => {
      const end = view.toDiagram(to);
      const over = boxAt(boxes, end);
      return { end, over };
    };
    view.hold();
    followPointer(e, {
      onMove: (to) => {
        const { end, over } = read(to);
        setLinking({ from, to: over === from ? null : over, end });
      },
      onDrop: (to) => {
        const { end, over } = read(to);
        setLinking(null);
        if (over !== null) link(from, over);
        else add({ at: end, link: { from } });
      },
      onCancel: () => setLinking(null),
    });
  };
  const onSpaceDown = (e: ReactPointerEvent) => {
    endNudge();
    if (linking) return setLinking(null);
    const start = view.toDiagram(e);
    if (e.shiftKey) {
      followPointer(e, {
        onMove: (to) => setMarquee({ from: start, to: view.toDiagram(to) }),
        onDrop: (to) => {
          const end = view.toDiagram(to);
          const [x0, x1, y0, y1] = [Math.min(start.x, end.x), Math.max(start.x, end.x), Math.min(start.y, end.y), Math.max(start.y, end.y)];
          choose([...boxes].filter(([, b]) => b.x < x1 && b.x + b.w > x0 && b.y < y1 && b.y + b.h > y0).map(([id]) => id));
          setMarquee(null);
        },
        onCancel: () => setMarquee(null),
      });
      return;
    }
    view.grab();
    followPointer(e, {
      onMove: (to) => view.pan(to.clientX - e.clientX, to.clientY - e.clientY),
      onDrop: () => {},
      onCancel: () => view.pan(0, 0),
      onPress: () => choose([]),
    });
  };
  const partOf = (target: EventTarget): { box: string | null; link: number | null; dot: boolean; field: boolean } => {
    const el = target as Element;
    const line = el.closest('[data-link]')?.getAttribute('data-link');
    return { box: el.closest('[data-box]')?.getAttribute('data-box') ?? null, link: line == null ? null : Number(line), dot: el.closest('[data-dot]') !== null, field: el.closest('textarea') !== null };
  };
  const onPointerDown = (e: ReactPointerEvent) => {
    byPointer.current = true;
    const on = partOf(e.target);
    if (e.button > 1 || on.field) return;
    if (e.button === 1) return onSpaceDown(e);
    if (on.dot && hovered !== null) return onDotDown(e, hovered);
    if (on.box !== null) return onBoxDown(e, on.box);
    if (on.link === null) return onSpaceDown(e);
    endNudge();
    choose([], on.link);
    focusOn.current = { link: on.link };
  };

  // ---------- What is drawn ----------

  const drawing = ((): LinkLine | null => {
    if (!linking) return null;
    const flat = { x: linking.end?.x ?? 0, y: linking.end?.y ?? 0, w: 1, h: 1, lines: [] };
    const to = linking.to ?? (linking.end ? 'end' : null);
    if (to === null) return null;
    const stub: Diagram = { ...diagram, nodes: linking.to === null ? [...diagram.nodes, { id: to, label: '', shape: 'box' }] : diagram.nodes, links: [{ from: linking.from, to, line: 'solid', arrow: 'end' }] };
    return linkLines(stub, linking.to === null ? new Map([...boxes, [to, flat]]) : boxes)[0] ?? null;
  })();
  const only = chosen.size === 1 ? nodes.get([...chosen][0] ?? '') : undefined;
  const line = chosenLink === null ? undefined : diagram.links[chosenLink];
  const dotted = linking || drag || writing ? null : hovered;
  const dottedBox = dotted === null || !onChange ? undefined : boxes.get(dotted);
  const written = writing && ('box' in writing ? { value: draft ? '' : labelOf(writing.box), box: boxes.get(writing.box) } : { value: diagram.links[writing.link]?.label ?? '', line: lines[writing.link] });

  const tools: DiagramTool[] = [
    { id: 'add', name: 'boardAddBox', icon: 'plus', keys: 'N', run: () => add() },
    ...(line || chosen.size > 0
      ? ([
          ...(line ? [] : [{ id: 'connect', name: 'boardConnect', icon: 'link', keys: 'C', off: !only, run: startLink } as const]),
          { id: 'rename', name: 'boardRenamePart', icon: 'edit', keys: 'F2', off: !only && !line, run: write },
          { id: 'look', name: line ? 'boardLine' : 'boardShape', icon: line ? 'orbit' : 'board', open: picking, run: () => setPicking((p) => !p) },
          { id: 'remove', name: 'boardRemovePart', icon: 'trash', keys: 'Del', run: remove },
        ] satisfies DiagramTool[])
      : [{ id: 'tidy', name: 'boardTidy', icon: 'spark', off: diagram.nodes.length < 2, run: () => { onChange?.({ at: {} }); view.fit(); say('boardSaidTidy'); } } satisfies DiagramTool]),
  ];

  return (
    <div className="dg" data-full={full || undefined} data-look={!onChange || undefined}>
      <div className="dg-stage" style={onChange ? undefined : { blockSize: Math.round(Math.min(LOOK_MAX, Math.max(LOOK_MIN, layout.height + PAD + LOOK_FOOT))) }}>
        <div
          ref={canvas}
          className="dg-canvas"
          role="group"
          aria-label={fillTemplate(t('boardDiagramLabel'), { name })}
          tabIndex={-1}
          data-camera={JSON.stringify(camera)}
          data-linking={linking ? true : undefined}
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerOver={(e) => {
            const on = partOf(e.target);
            if (!on.dot && e.pointerType !== 'touch') setHovered(on.box);
          }}
          onPointerLeave={() => setHovered(null)}
          onFocus={(e) => {
            const id = partOf(e.target).box;
            if (id === null) return;
            setCurrent(id);
            const box = boxes.get(id);
            if (!byPointer.current && box) view.reveal(box);
            byPointer.current = false;
            if (!byPointer.current && chosen.size === 0 && chosenLink === null) setChosen(new Set([id]));
          }}
          onClick={(e) => {
            // A press without a pointer: Space, or a screen reader.
            const on = partOf(e.target);
            if (e.detail !== 0) return;
            if (on.box !== null) choose([on.box]);
            else if (on.link !== null) choose([], on.link);
          }}
          onDoubleClick={(e) => {
            if (!onChange) return;
            const on = partOf(e.target);
            if (on.box !== null || on.link !== null) write();
            else if (!on.field && !on.dot) add({ at: view.toDiagram(e) });
          }}
        >
          <div className="dg-layer" style={{ transform: `translate(${String(camera.x)}px, ${String(camera.y)}px) scale(${String(camera.z)})`, '--zoom': camera.z } as React.CSSProperties}>
            <DiagramLinks lines={lines} names={linkNames} chosen={chosenLink} drawing={drawing} guides={drag?.guides ?? []} head={`${headId}-head`} writing={writing && 'link' in writing ? writing.link : null} />
            {diagram.nodes.map((node) => {
              const box = boxes.get(node.id);
              return (
                box && (
                  <DiagramBox
                    key={node.id}
                    node={node}
                    box={box}
                    name={names.get(node.id) ?? ''}
                    chosen={chosen.has(node.id)}
                    over={linking?.to === node.id}
                    stop={stop === node.id}
                    writing={writing !== null && 'box' in writing && writing.box === node.id}
                  />
                )
              );
            })}
            {dottedBox &&
              SIDES.map((side) => {
                const p = sideOf(dottedBox, side);
                return <span key={side} className="dg-dot" data-dot={side} title={t('boardDragToLink')} style={{ transform: `translate(${String(p.x)}px, ${String(p.y)}px) scale(${String(1 / camera.z)})` }} />;
              })}
            {marquee && (
              <span
                className="dg-marquee"
                style={{
                  transform: `translate(${String(Math.min(marquee.from.x, marquee.to.x))}px, ${String(Math.min(marquee.from.y, marquee.to.y))}px)`,
                  inlineSize: Math.abs(marquee.to.x - marquee.from.x),
                  blockSize: Math.abs(marquee.to.y - marquee.from.y),
                }}
              />
            )}
            {written && (
              <PartName
                label={t(written.box ? 'boardRenameBox' : 'boardRenameLink')}
                value={written.value}
                placeholder={draft ? t('boardNewBox') : ''}
                max={written.box ? NODE_LABEL_MAX : LINK_LABEL_MAX}
                at={written.box ?? { x: (written.line?.x ?? 0) - 70, y: (written.line?.y ?? 0) - 17, w: 140, h: 34 }}
                onEnd={endWriting}
              />
            )}
          </div>
          {diagram.nodes.length === 0 && <p className="dg-empty">{t('boardNoBoxes')}</p>}
        </div>
        {linking && !linking.end && <p className="dg-hint">{linking.to === null ? t('boardConnectHow') : fillTemplate(t('boardConnectTo'), { name: labelOf(linking.to) })}</p>}
        <div className="dg-foot">
          {picking && only && (
            <ShapePicker
              value={only.shape}
              onPick={(shape) => keep(changed(diagram, [only.id], { shape }))}
            />
          )}
          {picking && !only && chosen.size > 1 && <ShapePicker value={null} onPick={(shape) => keep(changed(diagram, [...chosen], { shape }))} />}
          {picking && line && chosenLink !== null && <LinePicker link={line} onPick={(part) => keep(linkChanged(diagram, chosenLink, (l) => ({ ...l, ...part })))} />}
          <div className="dg-tools" role="toolbar" aria-label={t('boardDiagramTools')}>
            {onChange && (
              <>
                <DiagramTools tools={tools} />
                <span className="dg-tools-gap" />
              </>
            )}
            <div className="dg-zooms">
              <DiagramTools tools={[{ id: 'out', name: 'vizZoomOut', icon: 'minus', keys: '-', off: !view.canZoomOut, run: view.zoomOut }]} />
              <button type="button" className="btn btn-quiet btn-small dg-zoom" aria-label={fillTemplate(t('boardFitNow'), { zoom: String(Math.round(camera.z * 100)) })} title={`${t('boardFit')} (0)`} onClick={view.fit}>
                {Math.round(camera.z * 100)}%
              </button>
              <DiagramTools tools={[{ id: 'in', name: 'vizZoomIn', icon: 'plus', keys: '+', off: !view.canZoomIn, run: view.zoomIn }]} />
            </div>
          </div>
        </div>
      </div>
      <p className="sr-only" aria-live="polite">
        {said}
      </p>
      {asText && diagram.nodes.length > 0 && <DiagramAsText diagram={diagram} />}
    </div>
  );
}

interface PartNameProps {
  label: string;
  value: string;
  placeholder: string;
  max: number;
  at: Pick<Box, 'x' | 'y' | 'w' | 'h'>;
  /** The words, or null when they are left as they were. */
  onEnd: (text: string | null) => void;
}

/** The words of a box or a link, written over it. Enter or a press elsewhere saves; Escape leaves them. */
function PartName({ label, value, placeholder, max, at, onEnd }: PartNameProps) {
  const field = useRef<HTMLTextAreaElement>(null);
  const over = useRef(false);
  useEffect(() => {
    field.current?.focus({ preventScroll: true });
    field.current?.select();
  }, []);
  const end = (text: string | null) => {
    if (over.current) return;
    over.current = true;
    onEnd(text);
  };
  return (
    <textarea
      ref={field}
      className="dg-name"
      aria-label={label}
      defaultValue={value}
      placeholder={placeholder}
      maxLength={max}
      rows={1}
      dir="auto"
      style={{ transform: `translate(${String(at.x)}px, ${String(at.y)}px)`, inlineSize: at.w, minBlockSize: at.h }}
      onBlur={(e) => end(e.currentTarget.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key !== 'Enter' && e.key !== 'Escape') return;
        e.preventDefault();
        end(e.key === 'Enter' ? e.currentTarget.value : null);
      }}
    />
  );
}
