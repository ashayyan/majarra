import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';
import { sizeLabel, type FileViewRequest } from '../fileview/api';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon, type LineIconName } from '../icons/LineIcon';
import { readFilesChanged } from '../sheets/api';
import { Floating, type Point } from '../sheets/Floating';
import { LoadError } from '../states/Blocks';
import { menuKey } from '../states/menuKeys';
import { addFolder, folderAct, folderEntries, folderRoots, removeFolder, type FolderEntry, type FolderProblem, type FolderRoot } from './api';
import { iconOf } from './kinds';

const PROBLEM_KEYS: Readonly<Record<FolderProblem, MessageKey>> = {
  gone: 'folderGone',
  outside: 'folderOutside',
  taken: 'folderTaken',
  bad_name: 'folderBadName',
  in_use: 'folderInUse',
  unreadable: 'folderUnreadable',
};
/** How long letters that are typed count as one word to look for. */
const WORD_MS = 700;
/** How often open folders are read again while the window shows, for what other programs put in them. */
const AGAIN_MS = 4000;

interface Node {
  /** `root` and the path in it, as one key. */
  key: string;
  root: string;
  path: string;
  name: string;
  level: number;
  folder: boolean;
  /** Null for a folder that was named at the top. */
  entry: FolderEntry | null;
  removable: boolean;
  at: number;
  of: number;
}
type Inside = { ok: true; entries: readonly FolderEntry[]; more: boolean } | { ok: false; problem: FolderProblem };
const keyOf = (root: string, path: string) => `${root}|${path}`;
const joined = (path: string, name: string) => (path === '' ? name : `${path}/${name}`);
const parentOf = (path: string) => path.split('/').slice(0, -1).join('/');

export interface FolderTreeProps {
  bridge: MajarraBridge;
  /** Only this chat's own folder; null: every folder there is. */
  threadId: string | null;
  /** The person can add a folder, and take it off again. */
  canAdd?: boolean;
  onOpen: (request: FileViewRequest) => void;
}

/** The folders and what is in them, as a tree. One stop for the keyboard: arrows walk it, Enter opens. */
export function FolderTree({ bridge, threadId, canAdd = false, onOpen }: FolderTreeProps): ReactNode {
  const t = useT();
  const id = useId();
  const tree = useRef<HTMLDivElement>(null);
  const [roots, setRoots] = useState<readonly FolderRoot[] | 'failed' | null>(null);
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [inside, setInside] = useState<ReadonlyMap<string, Inside>>(new Map());
  const [now, setNow] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ node: Node; at: Point } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [asking, setAsking] = useState<Node | null>(null);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const word = useRef({ text: '', at: 0 });

  const asked = useRef(new Map<string, number>());
  const read = async (root: string, path: string) => {
    const key = keyOf(root, path);
    const turn = (asked.current.get(key) ?? 0) + 1;
    asked.current.set(key, turn);
    const answer = await folderEntries(bridge, root, path);
    // Asked again since: only the last answer counts.
    if (asked.current.get(key) !== turn) return;
    setInside((was) => (JSON.stringify(was.get(key)) === JSON.stringify(answer) ? was : new Map(was).set(key, answer)));
  };
  const unfold = (root: string, path: string) => {
    setOpened((was) => new Set(was).add(keyOf(root, path)));
    void read(root, path);
  };
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    void folderRoots(bridge, threadId).then(async (answer) => {
      if (!live) return;
      const list = answer && threadId !== null ? answer.filter((r) => r.id === `chat:${threadId}`) : answer;
      setRoots(list ?? 'failed');
      // The first folder shows what is in it from the start.
      const first = list?.[0];
      if (!first) return;
      setOpened((was) => new Set(was).add(keyOf(first.id, '')));
      const entries = await folderEntries(bridge, first.id, '');
      if (live) setInside((was) => new Map(was).set(keyOf(first.id, ''), entries));
    });
    return () => {
      live = false;
    };
  }, [bridge, threadId, tries]);

  // What a bot writes comes in on its own, in every folder that is open.
  const again = useEffectEvent(() =>
    Promise.all(
      [...opened].map((key) => {
        const cut = key.indexOf('|');
        return read(key.slice(0, cut), key.slice(cut + 1));
      }),
    ),
  );
  useEffect(() => bridge.onFilesChanged?.((payload) => void (readFilesChanged(payload)?.kind === 'library' && again())), [bridge]);
  // Nobody tells of what other programs do: the folders are read when the person comes back, and now and then while the window shows.
  useEffect(() => {
    let busy = false;
    const look = () => void again();
    const timer = setInterval(() => {
      // A slow disk is not asked twice at once.
      if (busy || document.hidden) return;
      busy = true;
      void again().finally(() => (busy = false));
    }, AGAIN_MS);
    window.addEventListener('focus', look);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', look);
    };
  }, [bridge]);

  const all: Node[] = [];
  const under = (root: string, path: string, level: number) => {
    const held = inside.get(keyOf(root, path));
    if (!opened.has(keyOf(root, path)) || !held?.ok) return;
    held.entries.forEach((entry, i) => {
      const at = joined(path, entry.name);
      all.push({ key: keyOf(root, at), root, path: at, name: entry.name, level, folder: entry.folder, entry, removable: false, at: i + 1, of: held.entries.length });
      if (entry.folder) under(root, at, level + 1);
    });
  };
  const named = Array.isArray(roots) ? (roots as readonly FolderRoot[]) : [];
  named.forEach((r, i) => {
    all.push({ key: keyOf(r.id, ''), root: r.id, path: '', name: r.name, level: 1, folder: true, entry: null, removable: r.removable, at: i + 1, of: named.length });
    under(r.id, '', 2);
  });
  const stop = all.find((n) => n.key === now) ?? all[0];

  const focus = (node: Node | undefined) => {
    if (!node) return;
    setNow(node.key);
    tree.current?.querySelector<HTMLElement>(`[data-node="${CSS.escape(node.key)}"]`)?.focus();
  };
  const fold = (node: Node) => setOpened((was) => new Set([...was].filter((k) => k !== node.key)));
  const act = async (node: Node, act: Parameters<typeof folderAct>[1], done: MessageKey) => {
    const problem = await folderAct(bridge, act);
    setNote(problem ? { text: fillTemplate(t(PROBLEM_KEYS[problem]), { name: node.name }), bad: true } : { text: fillTemplate(t(done), { name: node.name }) });
    if (act.action !== 'reveal') await read(node.root, parentOf(node.path));
    return problem === null;
  };
  const reveal = (node: Node) => void act(node, { root: node.root, path: node.path, action: 'reveal' }, 'libraryRevealed');
  const activate = (node: Node) => {
    setNote(null);
    if (node.folder) return opened.has(node.key) ? fold(node) : unfold(node.root, node.path);
    if (node.entry?.opens) return onOpen({ root: node.root, path: node.path });
    reveal(node);
  };
  // The field has gone and the row has its new name: the focus goes to it.
  const [renames, setRenames] = useState(0);
  useEffect(() => {
    if (renames > 0) tree.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
  }, [renames]);
  const rename = async (node: Node, name: string) => {
    setRenaming(null);
    const next = name.trim();
    if (next !== '' && next !== node.name) {
      const done = await act(node, { root: node.root, path: node.path, action: 'rename', name: next }, 'folderRenamed');
      if (done) setNow(keyOf(node.root, joined(parentOf(node.path), next)));
    }
    setRenames((times) => times + 1);
  };
  const trash = async (node: Node) => {
    setAsking(null);
    const next = all[all.indexOf(node) + 1] ?? all[all.indexOf(node) - 1];
    if (await act(node, { root: node.root, path: node.path, action: 'trash' }, 'libraryTrashed')) focus(all.find((n) => n.key === next?.key));
  };
  const add = async () => {
    const list = await addFolder(bridge);
    if (!list) return setNote({ text: t('folderAddFailed'), bad: true });
    const made = list.find((r) => !named.some((n) => n.id === r.id));
    setRoots(list);
    if (!made) return;
    unfold(made.id, '');
    setNow(keyOf(made.id, ''));
  };
  const takeOff = async (node: Node) => {
    const list = await removeFolder(bridge, node.root);
    if (!list) return setNote({ text: t('folderAddFailed'), bad: true });
    setRoots(list);
    setNote({ text: fillTemplate(t('folderTakenOff'), { name: node.name }) });
    focus(all[0]);
  };

  const openMenu = (node: Node, at?: Point) => {
    const box = tree.current?.querySelector(`[data-node="${CSS.escape(node.key)}"]`)?.getBoundingClientRect();
    if (node.path === '' && !node.removable) return;
    focus(node);
    setMenu({ node, at: at ?? { x: (box?.left ?? 0) + 24, y: (box?.bottom ?? 0) + 2 } });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (!stop || !(e.target as HTMLElement).matches('[role="treeitem"]')) return;
    const at = all.indexOf(stop);
    const open = opened.has(stop.key);
    const run: Readonly<Record<string, () => void>> = {
      ArrowDown: () => focus(all[at + 1]),
      ArrowUp: () => focus(all[at - 1]),
      Home: () => focus(all[0]),
      End: () => focus(all.at(-1)),
      ArrowRight: () => (!stop.folder ? undefined : open ? focus(all[at + 1]?.level === stop.level + 1 ? all[at + 1] : undefined) : unfold(stop.root, stop.path)),
      ArrowLeft: () => (stop.folder && open ? fold(stop) : focus(all.slice(0, at).findLast((n) => n.level < stop.level))),
      Enter: () => activate(stop),
      ' ': () => activate(stop),
      F2: () => stop.path !== '' && setRenaming(stop.key),
      Delete: () => stop.path !== '' && setAsking(stop),
      ContextMenu: () => openMenu(stop),
    };
    const does = e.key === 'F10' && e.shiftKey ? () => openMenu(stop) : e.ctrlKey || e.metaKey || e.altKey ? undefined : run[e.key];
    if (does) {
      e.preventDefault();
      return does();
    }
    if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
    // Letters go to the next name that starts with them.
    const was = word.current;
    const text = (e.timeStamp - was.at < WORD_MS ? was.text : '') + e.key.toLowerCase();
    word.current = { text, at: e.timeStamp };
    const from = text.length > 1 ? at : at + 1;
    focus([...all.slice(from), ...all.slice(0, from)].find((n) => n.name.toLowerCase().startsWith(text)));
  };

  if (roots === null) {
    return (
      <p role="status" className="library-quiet">
        {t('folderLoading')}
      </p>
    );
  }
  if (roots === 'failed') return <LoadError onRetry={() => setTries(tries + 1)}>{t('folderLoadFailed')}</LoadError>;

  return (
    <div className="folders">
      {canAdd && (
        <div className="folders-head">
          <p id={`${id}-how`}>{t('folderHow')}</p>
          <button type="button" className="btn btn-small" aria-describedby={`${id}-how`} onClick={() => void add()}>
            <LineIcon name="plus" size={16} />
            {t('folderAdd')}
          </button>
        </div>
      )}
      <p role="status" className="library-note" data-bad={note?.bad}>
        {note?.text}
      </p>
      <div ref={tree} role="tree" aria-label={t('libraryFolders')} className="folders-tree" onKeyDown={onKeyDown}>
        {all.map((node) => {
          const open = opened.has(node.key);
          const held = inside.get(node.key);
          const indent = { '--level': String(node.level - 1) } as Readonly<Record<string, string>>;
          return (
            <div key={node.key} role="none" style={indent}>
              {renaming === node.key ? (
                <NameField name={node.name} onDone={(name) => void rename(node, name)} />
              ) : (
                <div
                  role="treeitem"
                  data-node={node.key}
                  tabIndex={node === stop ? 0 : -1}
                  className="folders-row"
                  aria-level={node.level}
                  aria-posinset={node.at}
                  aria-setsize={node.of}
                  aria-expanded={node.folder ? open : undefined}
                  aria-selected={node === stop}
                  onFocus={() => setNow(node.key)}
                  onClick={(e) => {
                    if ((e.target as HTMLElement).closest('button')) return;
                    focus(node);
                    activate(node);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    openMenu(node, { x: e.clientX, y: e.clientY });
                  }}
                >
                  <span className="folders-fold" data-open={open || undefined}>
                    {node.folder && <LineIcon name="chevron" size={14} />}
                  </span>
                  <LineIcon name={node.folder ? 'folder' : iconOf(node.name)} />
                  <bdi className="folders-name">{node.name}</bdi>
                  {node.entry && node.entry.bytes !== null && <small>{sizeLabel(node.entry.bytes)}</small>}
                  {(node.path !== '' || node.removable) && (
                    <button type="button" tabIndex={-1} className="btn btn-icon folders-more" aria-label={fillTemplate(t('libraryMore'), { name: node.name })} title={fillTemplate(t('libraryMore'), { name: node.name })} onClick={() => openMenu(node)}>
                      <LineIcon name="more" />
                    </button>
                  )}
                </div>
              )}
              {asking?.key === node.key && (
                <div className="library-ask" role="alertdialog" aria-label={fillTemplate(t('libraryTrashAsk'), { name: node.name })}>
                  <p>{fillTemplate(t(node.folder ? 'folderTrashAsk' : 'libraryTrashAsk'), { name: node.name })}</p>
                  <div className="library-answers">
                    <button type="button" className="btn btn-bad-fill btn-small" autoFocus onClick={() => void trash(node)}>
                      {t('libraryTrash')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-quiet btn-small"
                      onClick={() => {
                        setAsking(null);
                        focus(node);
                      }}
                    >
                      {t('libraryNo')}
                    </button>
                  </div>
                </div>
              )}
              {open && held && (!held.ok || held.entries.length === 0 || held.more) && (
                <p className="folders-says" role={held.ok ? undefined : 'alert'}>
                  {held.ok ? t(held.more ? 'folderMore' : 'folderEmpty') : fillTemplate(t(PROBLEM_KEYS[held.problem]), { name: node.name })}
                </p>
              )}
            </div>
          );
        })}
      </div>
      {menu && (
        <NodeMenu
          node={menu.node}
          at={menu.at}
          onClose={() => setMenu(null)}
          items={[
            ...(menu.node.folder ? [] : menu.node.entry?.opens ? [{ id: 'open', icon: 'file' as const, label: 'libraryOpen' as const, run: () => activate(menu.node) }] : []),
            ...(menu.node.path === ''
              ? [{ id: 'off', icon: 'close' as const, label: 'folderTakeOff' as const, run: () => void takeOff(menu.node) }]
              : [
                  { id: 'reveal', icon: 'folder' as const, label: 'libraryReveal' as const, run: () => reveal(menu.node) },
                  { id: 'rename', icon: 'edit' as const, label: 'folderRename' as const, run: () => setRenaming(menu.node.key) },
                  { id: 'trash', icon: 'trash' as const, label: 'libraryTrash' as const, bad: true, run: () => setAsking(menu.node) },
                ]),
          ]}
        />
      )}
    </div>
  );
}

function NodeMenu({ node, at, items, onClose }: { node: Node; at: Point; items: readonly { id: string; icon: LineIconName; label: MessageKey; bad?: boolean; run: () => void }[]; onClose: () => void }) {
  const t = useT();
  return (
    <Floating at={at} role="menu" label={fillTemplate(t('libraryMore'), { name: node.name })} className="sg-menu" onClose={onClose} onKeyDown={(e) => menuKey(e, onClose, onClose)}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          tabIndex={-1}
          className="row"
          data-bad={item.bad}
          onClick={() => {
            onClose();
            item.run();
          }}
        >
          <LineIcon name={item.icon} />
          {t(item.label)}
        </button>
      ))}
    </Floating>
  );
}

/** A new name, typed where the old one stood: Enter or leaving takes it, Escape keeps the old one. */
function NameField({ name, onDone }: { name: string; onDone: (name: string) => void }) {
  const t = useT();
  const field = useRef<HTMLInputElement>(null);
  const over = useRef(false);
  useEffect(() => {
    const el = field.current;
    el?.focus();
    // The ending stays unless the person chooses it too.
    const dot = name.lastIndexOf('.');
    el?.setSelectionRange(0, dot > 0 ? dot : name.length);
  }, [name]);
  const end = (next: string) => {
    if (over.current) return;
    over.current = true;
    onDone(next);
  };
  return (
    <div className="folders-row" data-naming="true">
      <input
        ref={field}
        className="field"
        aria-label={fillTemplate(t('folderNewName'), { name })}
        dir="auto"
        defaultValue={name}
        maxLength={255}
        onBlur={(e) => end(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
          e.preventDefault();
          e.stopPropagation();
          end(e.key === 'Enter' ? e.currentTarget.value : name);
        }}
      />
    </div>
  );
}
