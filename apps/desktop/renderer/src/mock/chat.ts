/** Chat essentials in the mock bridge (package 5). */
import { titleFrom } from '../chat/api';
import { answer, fields, refuse, stamp, type MockPackage } from './packages';

const THREAD = '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e01';
export const SAMPLE_PLAN = {
  id: '91a20000-0000-4000-8000-000000000001',
  text: '1. Read the old site\n2. Write the home page\n3. Ask you to check it',
  status: 'draft',
  createdAt: '2026-12-24T09:00:00.000Z',
};
const PROMPTS = {
  prompts: [
    { id: '91a20000-0000-4000-8000-000000000011', name: 'Weekly report', text: 'Write this week in five lines, with what is still open.' },
    { id: '91a20000-0000-4000-8000-000000000012', name: 'Plain words', text: 'Say that again in plain words.' },
  ],
};
const CONTEXT = { engine: 'claude', usedTokens: 64_000, windowTokens: 200_000, compactedAt: null as string | null, summed: 0, compacting: false };
const FILES = [
  { ref: '91a20000-0000-4000-8000-000000000021', name: 'site/index.html' },
  { ref: '91a20000-0000-4000-8000-000000000022', name: 'notes.md' },
];

/** How long between two pieces of a side answer, and before a plan is there to read. */
const STEP_MS = 40;
const SIDE_ANSWER = ['It keeps the old prices ', 'because your notes name them. ', 'Nothing in the chat changed.'];
const DRAFT = '1. Read what is there\n2. Do the work in small steps\n3. Check it and tell you';

type Plan = Omit<typeof SAMPLE_PLAN, 'status'> & { status: 'draft' | 'approved' | 'dismissed' };
type Thread = Parameters<MockPackage>[0]['threads'][number];

export const createChatMock: MockPackage = ({ threads, queues, said, say, push }) => {
  const gone = new Map<string, Thread>();
  const plans = new Map<string, Plan>([[THREAD, { ...SAMPLE_PLAN, status: 'draft' }]]);
  const contexts = new Map<string, typeof CONTEXT>();
  const sides = new Map<string, { threadId: string; seq: number; timer: ReturnType<typeof setTimeout> | undefined }>();
  let prompts = PROMPTS.prompts;

  const setPlan = (thread: Thread, on: boolean, plan = plans.get(thread.id)) => {
    if (on) thread.planMode = true;
    else delete thread.planMode;
    if (plan) plans.set(thread.id, plan);
    push('thread.changed', { threadId: thread.id, what: 'plan' });
  };
  const changed = (thread: Thread) => {
    push('thread.changed', { threadId: thread.id, what: 'list' });
    return answer(thread);
  };
  const picked = (name: string, size?: number) => answer({ files: [{ id: crypto.randomUUID(), name, kind: 'file', ...(size !== undefined && { size }) }], refused: [] });
  /** Says the side answer piece by piece, then that it is done. */
  const speak = (sideId: string, left: readonly string[]) => {
    const side = sides.get(sideId);
    if (!side) return;
    side.timer = setTimeout(() => {
      const [text, ...rest] = left;
      const event = { sideId, threadId: side.threadId, seq: side.seq++ };
      side.timer = undefined;
      push('side.event', text === undefined ? { ...event, type: 'done' } : { ...event, type: 'delta', text });
      if (text !== undefined) speak(sideId, rest);
    }, STEP_MS);
  };
  const hush = (sideId: string) => {
    const side = sides.get(sideId);
    if (!side?.timer) return;
    clearTimeout(side.timer);
    side.timer = undefined;
    push('side.event', { sideId, threadId: side.threadId, seq: side.seq++, type: 'done' });
  };

  return (channel, payload) => {
    const p = fields(payload);
    const threadId = String(p.threadId);
    const thread = threads.find((t) => t.id === threadId);
    switch (channel) {
      case 'thread.list': {
        if (p.archived === true) return answer(threads.filter((t) => t.archivedAt).sort((a, b) => String(b.archivedAt).localeCompare(String(a.archivedAt))));
        const shown = threads.filter((t) => t.archivedAt === undefined);
        return answer([...shown.filter((t) => t.pinnedAt).sort((a, b) => String(b.pinnedAt).localeCompare(String(a.pinnedAt))), ...shown.filter((t) => !t.pinnedAt)]);
      }
      case 'thread.search': {
        const words = String(p.query).trim().toLowerCase();
        const hits = threads
          .filter((t) => p.archived === true || t.archivedAt === undefined)
          .flatMap((t) => {
            const hit = { threadId: t.id, title: t.title, archived: t.archivedAt !== undefined };
            return [
              ...(t.title.toLowerCase().includes(words) ? [{ ...hit, messageId: null, role: null, snippet: t.title, at: t.updatedAt }] : []),
              ...said(t.id)
                .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.text.toLowerCase().includes(words))
                .map((m) => ({ ...hit, messageId: m.id, role: m.role, snippet: around(m.text, words), at: m.createdAt })),
            ];
          });
        return answer({ hits: hits.slice(0, typeof p.limit === 'number' ? p.limit : 50) });
      }
      case 'thread.rename':
        if (!thread) return refuse('NOT_FOUND');
        thread.title = typeof p.words === 'string' ? titleFrom(p.words.replace(/\bghp_[A-Za-z0-9]{36}\b/g, '[key]')) : String(p.title).trim();
        return changed(thread);
      case 'thread.pin':
        if (!thread) return refuse('NOT_FOUND');
        if (p.on === true) thread.pinnedAt = stamp();
        else delete thread.pinnedAt;
        return changed(thread);
      case 'thread.archive':
        if (!thread) return refuse('NOT_FOUND');
        if (p.on === true) thread.archivedAt = stamp();
        else delete thread.archivedAt;
        return changed(thread);
      case 'thread.deleteInfo':
        if (!thread) return refuse('NOT_FOUND');
        return answer({ running: false, helpers: threads.filter((t) => t.parentThreadId === threadId).length, copy: null, facts: threadId === THREAD ? 2 : 0, routine: null });
      case 'thread.delete': {
        const family = threads.filter((t) => t.id === threadId || t.parentThreadId === threadId);
        if (!thread) return refuse('NOT_FOUND');
        for (const t of family) {
          gone.set(t.id, t);
          threads.splice(threads.indexOf(t), 1);
        }
        push('thread.changed', { threadId, what: 'list' });
        return answer({ threadIds: family.map((t) => t.id), undoMs: 30_000 });
      }
      case 'thread.restore': {
        const back = gone.get(threadId);
        if (!back) return refuse('NOT_FOUND');
        for (const t of [...gone.values()]) {
          if (t !== back && t.parentThreadId !== threadId) continue;
          gone.delete(t.id);
          threads.push(t);
        }
        return changed(back);
      }
      case 'thread.export':
        return thread ? answer({ saved: true }) : refuse('NOT_FOUND');
      case 'thread.context':
        return answer(contexts.get(threadId) ?? CONTEXT);
      case 'thread.compact':
        if (contexts.has(threadId)) return answer({ status: 'nothing' });
        contexts.set(threadId, { ...CONTEXT, usedTokens: 18_000, compactedAt: stamp(), summed: 12 });
        push('thread.changed', { threadId, what: 'context' });
        return answer({ status: 'started' });
      case 'thread.send':
        // A turn in plan mode ends with a plan to read.
        if (thread?.planMode) {
          setTimeout(() => {
            if (thread.planMode) setPlan(thread, true, { id: crypto.randomUUID(), text: DRAFT, status: 'draft', createdAt: stamp() });
          }, STEP_MS);
        }
        return undefined;
      case 'plan.get':
        return answer({ on: thread?.planMode === true, plan: plans.get(threadId) ?? null });
      case 'plan.setMode':
        if (!thread) return refuse('NOT_FOUND');
        if (thread.roomId !== undefined) return answer({ on: false, refused: 'ROOM' });
        setPlan(thread, p.on === true);
        return answer({ on: p.on });
      case 'plan.save':
      case 'plan.approve':
      case 'plan.dismiss': {
        const plan = plans.get(threadId);
        if (!thread || !plan || plan.id !== p.planId || plan.status !== 'draft') return refuse('PLAN_CONFLICT');
        if (channel === 'plan.dismiss') {
          setPlan(thread, false, { ...plan, status: 'dismissed' });
          return answer({ on: false });
        }
        const next: Plan = { ...plan, text: String(p.text) };
        if (channel === 'plan.save') {
          setPlan(thread, thread.planMode === true, next);
          return answer(next);
        }
        setPlan(thread, false, { ...next, status: 'approved' });
        return answer({ message: say(threadId, `Do this plan:\n\n${next.text}`) });
      }
      case 'side.ask': {
        if (thread?.roomId !== undefined) return answer({ refused: 'ROOM' });
        const known = typeof p.sideId === 'string' ? p.sideId : null;
        if (known !== null && !sides.has(known)) return refuse('NOT_FOUND');
        if (known === null && sides.size >= 2) return answer({ refused: 'TWO_OPEN' });
        const sideId = known ?? crypto.randomUUID();
        if (known === null) sides.set(sideId, { threadId, seq: 0, timer: undefined });
        speak(sideId, SIDE_ANSWER);
        return answer({ sideId });
      }
      case 'side.stop':
      case 'side.close':
        hush(String(p.sideId));
        if (channel === 'side.close') sides.delete(String(p.sideId));
        return answer({ ok: true });
      case 'thread.queue.edit': {
        const queued = (queues.get(threadId) ?? []).map((q) => (q.id === p.id ? { ...q, text: String(p.text) } : q));
        queues.set(threadId, queued);
        return answer({ queued });
      }
      case 'attach.text':
        return picked(String(p.name), String(p.text).length);
      case 'attach.chat':
        return thread ? picked(thread.title) : refuse('NOT_FOUND');
      case 'attach.find':
        return answer({ files: FILES.filter((f) => f.name.toLowerCase().includes(String(p.query).toLowerCase())) });
      case 'attach.file': {
        const file = FILES.find((f) => f.ref === p.ref);
        return file ? picked(file.name, 2_400) : refuse('NOT_FOUND');
      }
      case 'prompt.save': {
        const saved = { id: typeof p.id === 'string' ? p.id : crypto.randomUUID(), name: String(p.name).trim(), text: String(p.text) };
        prompts = prompts.some((x) => x.id === saved.id) ? prompts.map((x) => (x.id === saved.id ? saved : x)) : [...prompts, saved];
        return answer({ prompts });
      }
      case 'prompt.remove':
        prompts = prompts.filter((x) => x.id !== p.id);
        return answer({ prompts });
      case 'prompt.list':
        return answer({ prompts });
      default:
        return undefined;
    }
  };
};

/** The words around the first match, on one line. */
function around(text: string, words: string): string {
  const line = text.replace(/\s+/g, ' ');
  const from = Math.max(0, line.toLowerCase().indexOf(words) - 40);
  return `${from > 0 ? '…' : ''}${line.slice(from, from + 160)}`;
}
