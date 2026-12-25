# Feature contract 2: packages 7 to 10

> **For agentic workers:** This is Stage 0 of four plans. One builder adds all of it in **one commit**, after Stage 0a. After that commit nobody edits a file listed under "Frozen" without a new contract commit. Where a plan and this file differ, this file wins.

**Goal:** Every channel, push, table and shared type of Work and automations, Code workspace, Your server and phone, and Handover leftovers is in the repo, typed, and answers "not ready yet", so four packages can be built side by side in one worktree.

**Checked while writing (2026-12-24, on `4f9585fe`):** sections 2 and 3 were applied to a copy of `packages/shared/src`; `tsc` (6.0.3, the repo's strict options) passes there, the module loads on Node 24.24.0, the channel list and the request schemas name the same 478 channels (one more went since: `documents.list`, which nothing called), and a few good and bad payloads were tried. The four migrations ran up, down and up again on a database in memory made by the repo's own migrations 1 to 65, with an event routine, a goal, an audit log and a turn of a git copy in it, with a foreign key check (SQLite 3.54.1). **Not checked:** the type check of core, main and the renderer against these shapes, vitest, and Electron. The places in section 7 come from a search.

**Plans:** `2026-12-24-{work-and-automations,code-workspace,server-and-phone,handover-leftovers}.md`, packages 7, 8, 9 and 10. The first contract is `2026-12-24-feature-contract.md`.

## Rules every package follows

1. The rules of the first contract hold: "not ready" is `NotImplementedError(channel)`; an old channel never ignores a new field (section 6); main judges paths, commands, terms, schedules and secrets; `ChatFamily` is the only walk over helper, role and handoff chats; `ENGINE_POLICY` rows do not change.
2. **Schema numbers v66 to v69 are taken and frozen here.** All four land together. A later change takes v70 or higher. "Migration" in a plan means the store on top of it.
3. **One clock.** Only `RoutineScheduler` decides that a stored time has come; `LimitWaits`, `MailTrigger` and `PullWatch` are `DueSource`s of it. A wait inside a running job stays in `JobRunner`.
4. **One job, one runner.** `goal_job.held` is the gate, checked in `JobRunner` itself; `Orchestrator`'s `held` option refuses every other way into that chat.
5. **Nothing the person did not press costs more than before.** Work that goes on, or starts with nobody there, is `unattended`, keeps its account and engine, never moves to a paid key by itself, and stops at the daily cap with a reason.
6. **Outside words never become the person's words.** Text of a page, log, pull request, terminal, event, mail, API or other program reaches a bot as `context` or as an attached text, which marks the chat as having read outside text.
7. **No file of the person is written over unseen.** Undo, a return from the server and its undo go file by file: move the present file aside, hash it, go on only when it is what we expect, else put it back and say so. `FolderSnapshots.restore` is for God mode only.
8. **A yes is for what was shown.** Every answer from a phone, from another window or by typing names the card and, where the text can change, the hash of it. Payments are never answered by a typed yes, a phone, Slack or another program.
9. Copy: `en.json` only. New keys start with `task`, `today`, `limit`, `trigger`, `setup`, `checkIn`, `hook`, `bundle`, `apiPlugin`, `network` (7); `undo`, `note`, `action`, `preview`, `pull`, `outside`, `import` (8); `move`, `backup`, `device` (9); `buy`, `conn`, `shot`, `about`, `batch` (10). The mount commit gives each package one run of lines; keys are added when they are used.
10. A finished file is renamed with `moveInto` or `moveIntoNow`. Two files never differ only by case.

## 1. Channel names

`packages/shared/src/channels.ts`: after `'settings.setReadAloud'`, in this order. 113 new, 1 gone (`usage.setPlanPrice`), 477 in all. The same order goes in `BRIDGE_CHANNELS` (`renderer/src/bridge.ts`) and `EXPECTED_CHANNELS` (`e2e/bridge-contract.ts`). Request and response of each stand in section 2, in the file named here.

| Package | Channels | Shared file |
|---|---|---|
| 7 | 11 `task.*`, `today.*`, `limit.*`, `approval.say` | `work.ts` |
| 7 | 10 `trigger.*`, `inbound.*` | `trigger.ts` |
| 7 | 24 `setup.*`, `checkIn.*`, `apiPlugin.*`, `network.*`, `hook.*`, `bundle.*` | `automation.ts` |
| 8 | 36 | `code-workspace.ts` |
| 9 | 7 `ownServer.*` (four new), `machine.accounts`, `machine.signIn`, `job.goOn` | `server-work.ts` |
| 9 | 8 `serverMove.*` | `job-move.ts` |
| 9 | 7 `backup.*` | `backup.ts` |
| 10 | 10 | `extras.ts` |

```ts
  // Work and automations (2026-12-24)
  'task.list',
  'task.create',
  'task.update',
  'task.move',
  'task.remove',
  'task.restore',
  'today.list',
  'today.setAside',
  'limit.get',
  'limit.set',
  'approval.say',
  'trigger.list',
  'trigger.save',
  'trigger.remove',
  'trigger.copy',
  'trigger.makeSecret',
  'trigger.pasteSecret',
  'trigger.test',
  'trigger.deliveries',
  'inbound.get',
  'inbound.set',
  'setup.list',
  'setup.decide',
  'checkIn.get',
  'checkIn.set',
  'apiPlugin.list',
  'apiPlugin.pick',
  'apiPlugin.add',
  'apiPlugin.pasteKey',
  'apiPlugin.remove',
  'network.get',
  'network.set',
  'network.pickCertificate',
  'network.dropCertificate',
  'hook.list',
  'hook.save',
  'hook.turnOn',
  'hook.turnOff',
  'hook.remove',
  'hook.runs',
  'hook.test',
  'bundle.choices',
  'bundle.save',
  'bundle.pick',
  'bundle.import',
  // Code workspace
  'undo.list',
  'undo.preview',
  'undo.apply',
  'undo.revert',
  'code.notes',
  'code.addNote',
  'code.removeNotes',
  'code.putBack',
  'code.review',
  'code.writeText',
  'terminal.list',
  'action.list',
  'action.save',
  'action.remove',
  'action.run',
  'action.stop',
  'preview.open',
  'preview.place',
  'preview.act',
  'preview.close',
  'preview.pick',
  'preview.cancelPick',
  'pr.list',
  'pr.get',
  'pr.log',
  'pr.ask',
  'pr.decide',
  'pr.watch',
  'pr.open',
  'outside.get',
  'outside.set',
  'outside.newPort',
  'outside.add',
  'outside.remove',
  'import.pick',
  'import.apply',
  // Your server and phone
  'ownServer.devices',
  'ownServer.unpairDevice',
  'ownServer.addPhone',
  'ownServer.setPhonePush',
  'machine.accounts',
  'machine.signIn',
  'job.goOn',
  'serverMove.check',
  'serverMove.start',
  'serverMove.get',
  'serverMove.bringBack',
  'serverMove.stop',
  'serverMove.keepHere',
  'serverMove.undo',
  'serverMove.answer',
  'backup.get',
  'backup.cancel',
  'backup.create',
  'backup.pick',
  'backup.read',
  'backup.restore',
  'backup.putBack',
  // Handover leftovers
  'approval.purchase',
  'job.openPage',
  'connection.check',
  'attach.screens',
  'attach.screen',
  'app.about',
  'app.openNews',
  'payments.batch',
  'payments.endBatch',
  'settings.setPaymentBatch',
```

**Pushes** (`IPC_PUSH_CHANNEL_NAMES`, after `TOOL_OUTPUT_CHANNEL`; 19 in all). Each sender is shaped like `createUpdatesChangedSender`.

| Const | Name | Preload | Sender in `run-events.ts` | Payload and reader | Sent by |
|---|---|---|---|---|---|
| `WORK_CHANGED_CHANNEL` | `work.changed` | `onWorkChanged` | `createWorkChangedSender`, at most 4 a second, joined | `workChangedPayloadSchema`, `parseWorkChangedPayload` | package 7 |
| `CODE_CHANGED_CHANNEL` | `code.changed` | `onCodeChanged` | `createCodeChangedSender` | `codeChangedPayloadSchema`, `parseCodeChangedPayload` | package 8 |
| `SERVER_MOVE_UPDATED_CHANNEL` | `serverMove.updated` | `onServerMoveUpdated` | `createServerMoveUpdatedSender`, at most 1 a second, the last one always | `jobMoveSchema`, `parseServerMoveUpdatedPayload` | package 9 |
| `BACKUP_UPDATED_CHANNEL` | `backup.updated` | `onBackupUpdated` | `createBackupUpdatedSender`, at most 4 a second, the last one always | `backupStateSchema`, `parseBackupUpdatedPayload` | package 9 |

## 2. New shared files

Copy as they are. `index.ts` gains `export * from` for each (section 3).

### `packages/shared/src/read-payload.ts`: The reader of a push

```ts
import type { z } from 'zod';

export type Parsed<T> = { ok: true; payload: T } | { ok: false; issues: { path: string; code: string }[] };
/** Checks a push before main sends it and again in the window. Never throws; the issues hold paths and codes only. */
export function readPayload<T>(schema: z.ZodType<T>, payload: unknown): Parsed<T> {
  const r = schema.safeParse(payload);
  return r.success ? { ok: true, payload: r.data } : { ok: false, issues: r.error.issues.map((i) => ({ path: i.path.join('.'), code: String(i.code) })) };
}
```

### `packages/shared/src/work.ts`: Tasks, Today, going on after a limit, yes in chat

```ts
import { z } from 'zod';
import { secretOk } from './paste.js';
import { type Parsed, readPayload } from './read-payload.js';

export const TASK_COLUMNS = ['todo', 'working', 'needs', 'done'] as const;
export const TASK_STATES = ['todo', 'turn', 'working', 'waiting_limit', 'on_server', 'question', 'held', 'failed', 'done'] as const;
export const TASK_TITLE_MAX = 200;
export const TASK_NOTES_MAX = 3_500;
export const TASKS_MAX = 500;
/** Tasks of one bot at work at the same time. */
export const TASKS_AT_ONCE = 3;
export const TODAY_ROWS_MAX = 50;
export const SAY_TEXT_MAX = 200;

const id = z.uuid();
const time = z.iso.datetime();
const title = z.string().trim().min(1).max(TASK_TITLE_MAX);
const notes = z.string().max(TASK_NOTES_MAX);

export const taskViewSchema = z.strictObject({
  id, title: z.string().min(1).max(TASK_TITLE_MAX), notes, botId: id.nullable(),
  column: z.enum(TASK_COLUMNS), state: z.enum(TASK_STATES),
  threadId: id.nullable(), jobId: z.string().min(1).max(128).nullable(),
  /** The step at work, the question or the reason it failed. */
  line: z.string().max(300).nullable(),
  stepsDone: z.int().min(0), stepsAll: z.int().min(0), waitsUntil: time.nullable(),
  position: z.number(), doneAt: time.nullable(), updatedAt: time,
});
export type TaskView = z.output<typeof taskViewSchema>;

export const TODAY_KINDS = ['approval', 'question', 'parked', 'plan', 'limit', 'held', 'setup', 'task_failed', 'routine_failed', 'trigger_stopped', 'goal_done', 'routine_done'] as const;
export const todayItemSchema = z.strictObject({
  key: z.string().min(1).max(200), kind: z.enum(TODAY_KINDS), botId: id.nullable(), threadId: id.nullable(),
  title: z.string().max(TASK_TITLE_MAX), line: z.string().max(300).nullable(), at: time,
});
export type TodayItem = z.output<typeof todayItemSchema>;
const rows = z.array(todayItemSchema).max(TODAY_ROWS_MAX);
export const todayViewSchema = z.strictObject({
  /** The local day, as 2026-12-24. */
  day: z.iso.date(), needs: rows, failed: rows, done: rows,
  /** How many more there are than the rows above. */
  more: z.strictObject({ needs: z.int().min(0), failed: z.int().min(0), done: z.int().min(0) }),
});
export type TodayView = z.output<typeof todayViewSchema>;

export const limitViewSchema = z.strictObject({
  threadId: id, engine: z.string().max(64), state: z.enum(['offer', 'waiting', 'ready']), until: time.nullable(),
  /** False: this engine's terms want a person there, so the chat waits for "Go on". */
  byItself: z.boolean(),
  /** An error code: why it did not go on. */
  problem: z.string().max(64).nullable(),
});
export type LimitView = z.output<typeof limitViewSchema>;

export const workRequestSchemas = {
  'task.list': z.strictObject({}),
  'task.create': z.strictObject({ title, notes: notes.optional(), botId: id.optional(), secretOk }),
  'task.update': z.strictObject({ id, title: title.optional(), notes: notes.optional(), botId: id.nullable().optional(), secretOk }),
  // `before`: the card it now stands above; null: last. Main says what the move means.
  'task.move': z.strictObject({ id, to: z.enum(['todo', 'working', 'done']), botId: id.optional(), before: id.nullable().optional() }),
  'task.remove': z.strictObject({ id }),
  'task.restore': z.strictObject({ id }),
  'today.list': z.strictObject({}),
  'today.setAside': z.strictObject({ keys: z.array(z.string().min(1).max(200)).min(1).max(TODAY_ROWS_MAX) }),
  'limit.get': z.strictObject({ threadId: id }),
  // True while the state is 'ready' means "Go on": it is sent now, as the person's own message.
  'limit.set': z.strictObject({ threadId: id, on: z.boolean() }),
  'approval.say': z.strictObject({ threadId: id, approvalId: z.string().min(1).max(128), text: z.string().max(SAY_TEXT_MAX) }),
} as const;

export interface WorkResponses {
  'task.list': { tasks: TaskView[] };
  'task.create': TaskView;
  'task.update': TaskView;
  'task.move': TaskView;
  'task.remove': { removed: boolean };
  'task.restore': TaskView;
  'today.list': TodayView;
  'today.setAside': TodayView;
  'limit.get': LimitView | null;
  'limit.set': LimitView | null;
  /** 'message': nothing was answered; the window sends the words as always. */
  'approval.say': { said: 'allowed' | 'denied' | 'message' };
}
export type WorkChannel = keyof typeof workRequestSchemas;

export const WORK_ERROR_CODES = Object.freeze([
  'TASK_NEEDS_BOT', 'TASK_HAS_QUESTION', 'TASK_WORKING', 'TASK_LIMIT',
  'TRIGGER_LIMIT', 'TRIGGER_IS_SCHEDULE', 'CLIPBOARD_EMPTY', 'SECRET_SHAPE', 'VAULT_CLOSED', 'PORT_TAKEN',
  'CHECK_IN_NEEDS_CAP', 'HOOK_CHANGED', 'HOOK_SHELL', 'API_FILE_UNUSABLE', 'API_NAME_TAKEN', 'NETWORK_READ_ONLY', 'NETWORK_SHAPE', 'BUNDLE_INVALID', 'BUNDLE_SECRET',
] as const);
export type WorkErrorCode = (typeof WORK_ERROR_CODES)[number];

export const workChangedPayloadSchema = z.strictObject({ what: z.array(z.enum(['tasks', 'today', 'limits', 'triggers', 'setup', 'hooks'])).min(1).max(6) });
export type WorkChangedPayload = z.output<typeof workChangedPayloadSchema>;
export const parseWorkChangedPayload = (p: unknown): Parsed<WorkChangedPayload> => readPayload(workChangedPayloadSchema, p);
```

### `packages/shared/src/trigger.ts`: Triggers and the receiver

```ts
import { z } from 'zod';
import { EVENT_NAME, EVENT_SOURCES } from './routine.js';

/** Triggers of one routine, beside its clock time. */
export const TRIGGERS_PER_ROUTINE = 10;
export const TRIGGER_FILTERS_MAX = 5;
export const TRIGGER_RUNS_PER_HOUR = 20;
export const TRIGGER_LOG_MAX = 200;
export const INBOUND_PORT = 47_615;

const id = z.uuid();
const time = z.iso.datetime();
export const triggerFilterSchema = z.strictObject({
  /** A path as `repository.full_name`; empty: the whole text. */
  field: z.string().max(200).regex(/^[A-Za-z0-9_.-]*$/),
  is: z.enum(['equals', 'contains']), value: z.string().trim().min(1).max(200),
});
export type TriggerFilter = z.output<typeof triggerFilterSchema>;
const filters = z.array(triggerFilterSchema).max(TRIGGER_FILTERS_MAX);

export const TRIGGER_SECRETS = ['made', 'pasted', 'none', 'old'] as const;
export const DELIVERY_STATUSES = ['started', 'held', 'filtered', 'repeat', 'refused', 'limited', 'off', 'failed', 'lost'] as const;
export const DELIVERY_REASONS = ['no_signature', 'bad_signature', 'too_old', 'not_json', 'hour_limit', 'waiting_full', 'closed', 'cap', 'engine', 'not_connected', 'error'] as const;

export const triggerViewSchema = z.strictObject({
  id, routineId: id, source: z.enum(EVENT_SOURCES), name: z.string().max(40),
  /** The whole address to paste in the other service; null for mail. */
  address: z.string().max(400).nullable(),
  filters, on: z.boolean(), secret: z.enum(TRIGGER_SECRETS),
  /** The routine runs on this alone and has no clock time: it cannot be removed, only changed in the routine. */
  isSchedule: z.boolean(),
  lastAt: time.nullable(), lastStatus: z.enum(DELIVERY_STATUSES).nullable(),
});
export type TriggerView = z.output<typeof triggerViewSchema>;

/** Never a body, a header or a sender. */
export const deliverySchema = z.strictObject({
  id: z.int().min(1), at: time, status: z.enum(DELIVERY_STATUSES), reason: z.enum(DELIVERY_REASONS).nullable(),
  times: z.int().min(1), threadId: id.nullable(),
});
export type Delivery = z.output<typeof deliverySchema>;

export const publicAddressSchema = z.string().max(300).refine((v) => {
  if (!URL.canParse(v)) return false;
  const u = new URL(v);
  return u.protocol === 'https:' && u.username === '' && u.password === '' && u.search === '' && u.hash === '';
}, { message: 'An https address' });
export const inboundViewSchema = z.strictObject({
  on: z.boolean(), state: z.enum(['off', 'on', 'port_taken', 'failed']), port: z.int().min(1024).max(65_535),
  /** The person's own tunnel or server in front of this PC. Only shown and copied. */
  publicAddress: publicAddressSchema.nullable(),
  /** The token of the old `inbound.json` still opens triggers whose secret is 'old'. */
  oldToken: z.boolean(), mail: z.boolean(),
});
export type InboundView = z.output<typeof inboundViewSchema>;

export const triggerRequestSchemas = {
  'trigger.list': z.strictObject({}),
  'trigger.save': z.strictObject({ id: id.optional(), routineId: id, source: z.enum(EVENT_SOURCES), name: z.string().regex(EVENT_NAME), filters, on: z.boolean() }),
  'trigger.remove': z.strictObject({ id }),
  // Main puts it on the clipboard. The secret is in no answer.
  'trigger.copy': z.strictObject({ id, what: z.enum(['address', 'secret']) }),
  'trigger.makeSecret': z.strictObject({ id }),
  'trigger.pasteSecret': z.strictObject({ id }),
  'trigger.test': z.strictObject({ id }),
  'trigger.deliveries': z.strictObject({ id }),
  'inbound.get': z.strictObject({}),
  'inbound.set': z.strictObject({
    on: z.boolean().optional(), port: z.int().min(1024).max(65_535).optional(), publicAddress: publicAddressSchema.nullable().optional(),
    /** "Replace the old token": the old address stops working. */
    dropOldToken: z.literal(true).optional(),
  }),
} as const;

export interface TriggerResponses {
  'trigger.list': { triggers: TriggerView[] };
  'trigger.save': TriggerView;
  'trigger.remove': { removed: boolean };
  'trigger.copy': { copied: boolean };
  'trigger.makeSecret': TriggerView;
  'trigger.pasteSecret': TriggerView;
  'trigger.test': { delivery: Delivery | null };
  'trigger.deliveries': { deliveries: Delivery[] };
  'inbound.get': InboundView;
  'inbound.set': InboundView;
}
export type TriggerChannel = keyof typeof triggerRequestSchemas;
```

### `packages/shared/src/automation.ts`: Setup proposals, check-in, API plugins, network rules, hooks, bundles

```ts
import { z } from 'zod';
import { allowScopeSchema } from './always-allow.js';
import { BOT_ROLE_PROMPT_MAX, BOT_TONES, botNameSchema, isBotModelId } from './bot.js';

const id = z.uuid();
const time = z.iso.datetime();
const line = (max: number) => z.string().trim().min(1).max(max);

// A bot's proposals for its own setup, and its check-in

export const SETUP_PENDING_MAX = 3;
/** No approval level, budget, engine, apps or folders: a proposal can only tighten safety. */
export const setupChangeSchema = z.strictObject({
  name: botNameSchema.optional(), tone: z.enum(BOT_TONES).nullable().optional(),
  model: z.string().refine(isBotModelId, { message: 'Not a model id' }).nullable().optional(),
  instructions: z.string().max(BOT_ROLE_PROMPT_MAX).optional(), neverRule: allowScopeSchema.optional(),
}).refine((c) => Object.keys(c).length > 0, { message: 'Nothing to change' });
export type SetupChange = z.output<typeof setupChangeSchema>;
export const setupProposalSchema = z.strictObject({
  id, botId: id, threadId: id.nullable(), change: setupChangeSchema,
  /** The bot's present value of each field in `change`; a rule has none. */
  was: z.strictObject({ name: z.string().max(40).optional(), tone: z.enum(BOT_TONES).nullable().optional(), model: z.string().max(100).nullable().optional(), instructions: z.string().max(BOT_ROLE_PROMPT_MAX).optional() }),
  why: z.string().max(500),
  /** The chat had read outside content, or another program wrote in it. */
  outside: z.boolean(), createdAt: time,
});
export type SetupProposal = z.output<typeof setupProposalSchema>;

export const CHECK_IN_MINUTES_MIN = 60;
export const CHECK_IN_MINUTES_MAX = 7 * 24 * 60;
export const checkInSchema = z.strictObject({
  on: z.boolean(), lookOutFor: z.string().max(1_000), everyMinutes: z.int().min(CHECK_IN_MINUTES_MIN).max(CHECK_IN_MINUTES_MAX),
  routineId: id.nullable(),
  /** Why it cannot be turned on: ENGINE_NOT_UNATTENDED or CHECK_IN_NEEDS_CAP. */
  refused: z.string().max(64).nullable(),
});
export type CheckIn = z.output<typeof checkInSchema>;

// API plugins and network rules

export const API_FILE_PROBLEMS = ['too_many', 'too_big', 'same_name', 'not_json', 'unusable'] as const;
export const apiSlugSchema = z.string().regex(/^[a-z0-9]{1,24}$/);
const pluginFile = z.string().min(1).max(200).refine((f) => !/[\\/]/.test(f), { message: 'A file name' });
export const apiPluginViewSchema = z.strictObject({
  file: pluginFile, slug: apiSlugSchema.nullable(), title: z.string().max(200), host: z.string().max(253).nullable(), operations: z.int().min(0),
  auth: z.enum(['none', 'bearer', 'header']), keyLabel: z.string().max(200).nullable(), keySaved: z.boolean(),
  problem: z.enum(API_FILE_PROBLEMS).nullable(),
});
export type ApiPluginView = z.output<typeof apiPluginViewSchema>;
export const apiAuthSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('none') }), z.strictObject({ kind: z.literal('bearer') }),
  z.strictObject({ kind: z.literal('header'), header: z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,63}$/) }),
]);

const site = z.string().trim().min(1).max(253);
const sites = z.array(site).max(500);
export const networkViewSchema = z.strictObject({
  /** The file says "managed", or this person cannot write it. */
  managed: z.boolean(), broken: z.boolean(), allow: sites, deny: sites,
  /** 'system', 'direct' or one address such as http://proxy.example:8080. */
  proxy: z.string().max(300),
  certificates: z.array(z.strictObject({ fingerprint: z.string().max(200), sites })).max(20),
});
export type NetworkView = z.output<typeof networkViewSchema>;

// Hooks and bundles

export const HOOK_EVENTS = ['reply_done', 'reply_failed', 'needs_you', 'goal_done', 'goal_failed'] as const;
export type HookEvent = (typeof HOOK_EVENTS)[number];
export const HOOK_SHELLS = ['bash', 'powershell'] as const;
export const HOOK_RUN_STATUSES = ['done', 'failed', 'timeout', 'stopped', 'outside', 'other_machine', 'changed'] as const;
export const HOOKS_MAX = 20;
const hookFields = { name: line(60), event: z.enum(HOOK_EVENTS), shell: z.enum(HOOK_SHELLS), command: line(2_000) };
export const hookViewSchema = z.strictObject({ id, ...hookFields, on: z.boolean(), lastAt: time.nullable(), lastStatus: z.enum(HOOK_RUN_STATUSES).nullable() });
export type HookView = z.output<typeof hookViewSchema>;
export const hookRunSchema = z.strictObject({ id: z.int().min(1), at: time, status: z.enum(HOOK_RUN_STATUSES), code: z.int().nullable(), tail: z.string().max(2_000) });
export type HookRun = z.output<typeof hookRunSchema>;

export const BUNDLE_KINDS = ['skill', 'prompt', 'api_plugin', 'hook'] as const;
const bundleKey = z.string().min(1).max(200);
const keys = z.array(bundleKey).max(100);
export const bundleItemSchema = z.strictObject({
  key: bundleKey, kind: z.enum(BUNDLE_KINDS), name: z.string().max(200),
  /** Something here has this name already: the person gives another one. */
  taken: z.boolean(),
  /** What it is, in full: a hook's command, a prompt's or skill's words, an API's address. */
  detail: z.string().max(100_000),
});
export type BundleItem = z.output<typeof bundleItemSchema>;

export const automationRequestSchemas = {
  'setup.list': z.strictObject({ botId: id.optional(), threadId: id.optional() }),
  'setup.decide': z.strictObject({ id, keep: z.boolean(), edited: setupChangeSchema.optional() }),
  'checkIn.get': z.strictObject({ botId: id }),
  'checkIn.set': z.strictObject({ botId: id, on: z.boolean(), lookOutFor: line(1_000), everyMinutes: checkInSchema.shape.everyMinutes }),
  'apiPlugin.list': z.strictObject({}),
  'apiPlugin.pick': z.strictObject({}),
  'apiPlugin.add': z.strictObject({ token: id, slug: apiSlugSchema, auth: apiAuthSchema }),
  'apiPlugin.pasteKey': z.strictObject({ file: pluginFile }),
  'apiPlugin.remove': z.strictObject({ file: pluginFile }),
  'network.get': z.strictObject({}),
  'network.set': z.strictObject({ allow: sites.optional(), deny: sites.optional(), proxy: z.string().trim().min(1).max(300).optional(), startAgain: z.literal(true).optional() }),
  'network.pickCertificate': z.strictObject({ sites: z.array(site).min(1).max(100) }),
  'network.dropCertificate': z.strictObject({ fingerprint: z.string().min(1).max(200) }),
  'hook.list': z.strictObject({}),
  'hook.save': z.strictObject({ id: id.optional(), ...hookFields }),
  // Main's own dialog shows the whole command; only its yes turns the hook on.
  'hook.turnOn': z.strictObject({ id }),
  'hook.turnOff': z.strictObject({ id }),
  'hook.remove': z.strictObject({ id }),
  'hook.runs': z.strictObject({ id }),
  'hook.test': z.strictObject({ id }),
  'bundle.choices': z.strictObject({}),
  'bundle.save': z.strictObject({ title: line(100), keys: keys.min(1) }),
  'bundle.pick': z.strictObject({}),
  'bundle.import': z.strictObject({ token: id, items: z.array(z.strictObject({ key: bundleKey, name: line(200).optional() })).min(1).max(100) }),
} as const;

export interface AutomationResponses {
  'setup.list': { proposals: SetupProposal[] };
  /** 'changed': the bot is not as it was; `proposal` holds the new comparison. */
  'setup.decide': { state: 'kept' | 'declined' | 'changed' | 'gone'; proposal: SetupProposal | null };
  'checkIn.get': CheckIn;
  'checkIn.set': CheckIn;
  'apiPlugin.list': { plugins: ApiPluginView[] };
  'apiPlugin.pick': { offer: { token: string; title: string; slug: string; host: string; operations: string[]; more: number } | null };
  'apiPlugin.add': { plugins: ApiPluginView[] };
  'apiPlugin.pasteKey': { plugins: ApiPluginView[] };
  'apiPlugin.remove': { plugins: ApiPluginView[] };
  'network.get': NetworkView;
  'network.set': NetworkView;
  'network.pickCertificate': NetworkView;
  'network.dropCertificate': NetworkView;
  /** `shell`: the one hooks run in on this PC. */
  'hook.list': { hooks: HookView[]; shell: (typeof HOOK_SHELLS)[number] };
  'hook.save': HookView;
  'hook.turnOn': HookView;
  'hook.turnOff': HookView;
  'hook.remove': { removed: boolean };
  'hook.runs': { runs: HookRun[] };
  'hook.test': { run: HookRun };
  'bundle.choices': { items: BundleItem[]; leftOut: { name: string; why: 'has_files' }[] };
  'bundle.save': { saved: boolean };
  'bundle.pick': { preview: { token: string; title: string; items: BundleItem[] } | null };
  'bundle.import': { added: string[]; failed: { key: string; why: string }[] };
}
export type AutomationChannel = keyof typeof automationRequestSchemas;
```

### `packages/shared/src/code-workspace.ts`: Undo, notes, actions, preview, pull requests, other tools, import

```ts
import { z } from 'zod';
import { attachedFileSchema } from './attachments.js';
import { type Parsed, readPayload } from './read-payload.js';
import { TERMINAL_COLS_MAX, TERMINAL_COLS_MIN, TERMINAL_ROWS_MAX, TERMINAL_ROWS_MIN } from './terminal.js';

export const UNDO_FILES_MAX = 300;
export const NOTES_MAX = 200;
export const NOTE_TEXT_MAX = 2_000;
export const ACTIONS_MAX = 12;
export const OUTSIDE_CLIENTS_MAX = 10;

const threadId = z.uuid();
const ref = z.string().min(1).max(128);
const id = z.uuid();
const time = z.iso.datetime();
const path = z.string().min(1).max(4_096);
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const cols = z.int().min(TERMINAL_COLS_MIN).max(TERMINAL_COLS_MAX);
const rows = z.int().min(TERMINAL_ROWS_MIN).max(TERMINAL_ROWS_MAX);

export const undoFileSchema = z.strictObject({
  path, change: z.enum(['edited', 'made', 'deleted']),
  /** Only 'ready' starts ticked. 'maybe_yours' can be ticked; the other two cannot. */
  state: z.enum(['ready', 'maybe_yours', 'changed_since', 'cannot']),
});
export const undoOfferSchema = z.strictObject({ token: id, late: z.boolean(), files: z.array(undoFileSchema).max(UNDO_FILES_MAX), more: z.int().min(0) });
export type UndoOffer = z.output<typeof undoOfferSchema>;
export const undoDoneSchema = z.strictObject({
  undoId: id.nullable(), putBack: z.array(path).max(UNDO_FILES_MAX),
  left: z.array(z.strictObject({ path, why: z.enum(['changed', 'locked', 'cannot']) })).max(UNDO_FILES_MAX),
  problem: z.enum(['expired', 'working', 'gone', 'failed']).nullable(),
});
export type UndoDone = z.output<typeof undoDoneSchema>;

const noteText = z.string().max(NOTE_TEXT_MAX).refine((t) => t.trim().length > 0, { message: 'Note is empty' });
const place = { path, side: z.enum(['old', 'new']), line: z.int().min(1) };
export const diffNoteSchema = z.strictObject({
  id, runId: ref.nullable(), ...place, lineText: z.string().max(2_000), text: z.string().max(NOTE_TEXT_MAX),
  author: z.enum(['person', 'bot']), createdAt: time,
  /** The line is not there any more; the note stands on the file. */
  moved: z.boolean(),
});
export type DiffNote = z.output<typeof diffNoteSchema>;

export const terminalRowSchema = z.strictObject({
  terminalId: z.string().min(1).max(100), shell: z.string().min(1).max(100), name: z.string().min(1).max(60),
  kind: z.enum(['shell', 'action']), actionId: id.nullable(), ended: z.boolean(),
  /** The local address its output named, as http://localhost:5173. */
  address: z.string().max(100).nullable(),
});
export type TerminalRow = z.output<typeof terminalRowSchema>;
export const ACTION_KINDS = ['setup', 'run', 'test', 'clean', 'other'] as const;
const actionFields = {
  kind: z.enum(ACTION_KINDS), name: z.string().trim().min(1).max(40),
  command: z.string().trim().min(1).max(1_000).refine((c) => !/[\r\n]/.test(c), { message: 'One line' }),
};
export const projectActionSchema = z.strictObject({ id, ...actionFields, onCopy: z.boolean(), terminalId: z.string().max(100).nullable() });
export type ProjectAction = z.output<typeof projectActionSchema>;
export const suggestedActionSchema = z.strictObject(actionFields);

export const previewStateSchema = z.strictObject({
  threadId, title: z.string().max(200), path: z.string().max(2_000), size: z.enum(['full', 'phone', 'tablet', 'laptop']),
  loading: z.boolean(), failed: z.boolean(),
});
export type PreviewState = z.output<typeof previewStateSchema>;
const rect = z.strictObject({ x: z.int().min(0).max(20_000), y: z.int().min(0).max(20_000), width: z.int().min(1).max(20_000), height: z.int().min(1).max(20_000) });

export const PR_PROBLEMS = ['none', 'no_remote', 'not_github', 'no_connection', 'auth', 'forbidden', 'offline', 'failed'] as const;
export type PrProblem = (typeof PR_PROBLEMS)[number];
const number = z.int().min(1).max(9_999_999_999);
const name = z.string().max(250);
const pullFields = { number, title: z.string().max(300), author: z.string().max(100), branch: name, draft: z.boolean(), updatedAt: time };
export const pullRowSchema = z.strictObject(pullFields);
export type PullRow = z.output<typeof pullRowSchema>;
export const MERGE_METHODS = ['merge', 'squash', 'rebase'] as const;
export const pullSchema = z.strictObject({
  ...pullFields, base: name, body: z.string().max(20_000), head: z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/),
  state: z.enum(['open', 'closed', 'merged']), mergeable: z.enum(['yes', 'conflict', 'blocked', 'checking']),
  methods: z.array(z.enum(MERGE_METHODS)).max(3), watching: z.boolean(), fix: z.boolean(),
  checks: z.array(z.strictObject({ id: z.string().max(100), name, state: z.enum(['waiting', 'passed', 'failed', 'skipped']), hasLog: z.boolean() })).max(100),
  comments: z.array(z.strictObject({ id: z.string().max(100), author: z.string().max(100), path: path.nullable(), line: z.int().nullable(), text: z.string().max(5_000), createdAt: time })).max(200),
  /** There are more checks or comments on GitHub. */
  more: z.boolean(),
});
export type Pull = z.output<typeof pullSchema>;
export const mergeAskSchema = z.strictObject({
  askId: id, repo: name, number, title: z.string().max(300), head: pullSchema.shape.head, base: name, method: z.enum(MERGE_METHODS),
  checks: z.strictObject({ state: z.enum(['passed', 'waiting', 'failed', 'none']), failed: z.array(name).max(20) }), expiresAt: time,
});
export type MergeAsk = z.output<typeof mergeAskSchema>;

export const outsideClientSchema = z.strictObject({ id, name: z.string().max(40), createdAt: time, lastUsedAt: time.nullable(), working: z.int().min(0) });
export const outsideViewSchema = z.strictObject({
  on: z.boolean(), state: z.enum(['off', 'on', 'port_taken', 'failed']), port: z.int().min(0).max(65_535), clients: z.array(outsideClientSchema).max(OUTSIDE_CLIENTS_MAX),
});
export type OutsideView = z.output<typeof outsideViewSchema>;

export const importOfferSchema = z.strictObject({
  importId: id,
  chats: z.array(z.strictObject({ id: ref, source: z.enum(['claude_code', 'codex']), title: z.string().max(200), project: z.string().max(200), messages: z.int().min(0), steps: z.int().min(0), at: time, there: z.boolean() })).max(200),
  /** Only to fill in the form of `localMcp.preview`, one server at a time. Names of variables, never their values. */
  servers: z.array(z.strictObject({ id: ref, name: z.string().max(100), command: z.string().max(1_000), args: z.array(z.string().max(2_000)).max(64), envNames: z.array(z.string().max(40)).max(20), problem: z.enum(['address', 'hidden_value', 'unusable']).nullable() })).max(50),
  skipped: z.int().min(0),
});
export type ImportOffer = z.output<typeof importOfferSchema>;

export const codeRequestSchemas = {
  'undo.list': z.strictObject({ threadId }),
  'undo.preview': z.strictObject({ threadId, runId: ref }),
  'undo.apply': z.strictObject({ threadId, token: id, paths: z.array(path).min(1).max(UNDO_FILES_MAX) }),
  'undo.revert': z.strictObject({ threadId, undoId: id }),
  'code.notes': z.strictObject({ threadId }),
  'code.addNote': z.strictObject({ threadId, runId: ref.nullable(), ...place, text: noteText }),
  'code.removeNotes': z.strictObject({ threadId, noteIds: z.array(id).min(1).max(NOTES_MAX) }),
  // part null: the whole file, from where the copy started.
  'code.putBack': z.strictObject({ threadId, path, part: z.strictObject({ index: z.int().min(0), hash }).nullable(), confirm: z.literal(true) }),
  'code.review': z.strictObject({ threadId, runId: ref.nullable() }),
  'code.writeText': z.strictObject({ threadId, what: z.enum(['commit', 'pull']) }),
  'terminal.list': z.strictObject({ threadId }),
  'action.list': z.strictObject({ threadId }),
  'action.save': z.strictObject({ threadId, id: id.nullable(), ...actionFields, onCopy: z.boolean() }),
  'action.remove': z.strictObject({ threadId, id }),
  'action.run': z.strictObject({ threadId, id, cols, rows }),
  'action.stop': z.strictObject({ terminalId: z.string().min(1).max(100) }),
  'preview.open': z.strictObject({ threadId, terminalId: z.string().min(1).max(100) }),
  // null hides it. Answers the state, so the window asks again on `code.changed` with what 'preview'.
  'preview.place': z.strictObject({ rect: rect.nullable() }),
  'preview.act': z.strictObject({ act: z.union([z.enum(['back', 'forward', 'reload']), z.strictObject({ size: previewStateSchema.shape.size })]) }),
  'preview.close': z.strictObject({}),
  'preview.pick': z.strictObject({ source: z.discriminatedUnion('kind', [z.strictObject({ kind: z.literal('preview') }), z.strictObject({ kind: z.literal('browser'), botId: id })]), mode: z.enum(['part', 'box']) }),
  'preview.cancelPick': z.strictObject({}),
  'pr.list': z.strictObject({ threadId, state: z.enum(['open', 'closed']) }),
  'pr.get': z.strictObject({ threadId, number }),
  'pr.log': z.strictObject({ threadId, number, checkId: z.string().min(1).max(100) }),
  'pr.ask': z.strictObject({ threadId, number, method: z.enum(MERGE_METHODS) }),
  'pr.decide': z.strictObject({ threadId, askId: id, decision: z.enum(['approve', 'deny']) }),
  'pr.watch': z.strictObject({ threadId, number, watching: z.boolean(), fix: z.boolean() }),
  'pr.open': z.strictObject({ threadId, number }),
  'outside.get': z.strictObject({}),
  'outside.set': z.strictObject({ on: z.boolean() }),
  'outside.newPort': z.strictObject({}),
  'outside.add': z.strictObject({ name: z.string().trim().min(1).max(40), copy: z.enum(['claude', 'json', 'key']) }),
  'outside.remove': z.strictObject({ id }),
  'import.pick': z.strictObject({ what: z.enum(['chats', 'servers']) }),
  'import.apply': z.strictObject({ importId: id, ids: z.array(ref).min(1).max(200), intoFolders: z.boolean() }),
} as const;

type File = z.output<typeof attachedFileSchema>;
export interface CodeResponses {
  /** The replies whose files can be looked at, newest first, at most 50. `undoId`: undone, and can be brought back. */
  'undo.list': { replies: { runId: string; files: number; undoId: string | null }[] };
  'undo.preview': { undo: UndoOffer | null; problem: 'none' | 'gone' | 'guessed' | 'shared' | 'working' | 'too_big' | 'nothing' | 'failed' | null };
  'undo.apply': UndoDone;
  'undo.revert': UndoDone;
  'code.notes': { notes: DiffNote[] };
  'code.addNote': { note: DiffNote | null; problem: 'moved' | 'limit' | null };
  'code.removeNotes': { removed: number };
  'code.putBack': { undoId: string | null; problem: 'changed' | 'locked' | 'working' | 'failed' | null };
  'code.review': { runId: string | null; problem: 'nothing' | 'engine' | 'busy' | 'cap' | null };
  'code.writeText': { title: string; body: string; problem: 'nothing' | 'no_model' | 'failed' | null };
  'terminal.list': { terminals: TerminalRow[] };
  'action.list': { actions: ProjectAction[]; suggested: z.output<typeof suggestedActionSchema>[]; problem: 'no_copy' | null };
  'action.save': { action: ProjectAction | null; problem: 'limit' | 'no_copy' | null };
  'action.remove': { removed: boolean };
  'action.run': { terminal: TerminalRow | null; problem: 'running' | 'limit' | 'failed' | 'no_copy' | null };
  'action.stop': { stopped: boolean };
  'preview.open': { state: PreviewState | null; problem: 'no_address' | 'not_running' | 'own_port' | null };
  'preview.place': { state: PreviewState | null };
  'preview.act': { state: PreviewState | null };
  'preview.close': { closed: boolean };
  /** `label` is for the chip only. The part's own words are in the attached text, which is outside text. */
  'preview.pick': { picked: { label: string; width: number; height: number; pictureLeftOut: boolean } | null; files: File[]; problem: 'cancelled' | 'timeout' | 'not_yours' | 'left' | 'failed' | null };
  'preview.cancelPick': { cancelled: boolean };
  'pr.list': { repo: string | null; pulls: PullRow[]; mine: number | null; problem: PrProblem | null };
  'pr.get': { pull: Pull | null; problem: PrProblem | null };
  'pr.log': { text: string; problem: PrProblem | null };
  'pr.ask': { ask: MergeAsk | null; problem: PrProblem | 'blocked' | null };
  'pr.decide': { done: 'merged' | 'denied' | null; problem: PrProblem | 'expired' | 'changed' | 'blocked' | null };
  'pr.watch': { watching: boolean; fix: boolean; problem: 'engine' | null };
  'pr.open': { opened: boolean };
  'outside.get': OutsideView;
  'outside.set': OutsideView;
  'outside.newPort': OutsideView;
  'outside.add': { client: z.output<typeof outsideClientSchema> | null; copied: boolean; problem: 'limit' | 'off' | null };
  'outside.remove': { removed: boolean };
  'import.pick': { offer: ImportOffer | null; problem: 'cancelled' | 'nothing' | 'has_sign_in' | 'failed' | null };
  'import.apply': { threadIds: string[]; folders: number; problem: 'expired' | null };
}
export type CodeChannel = keyof typeof codeRequestSchemas;

/** A chat another program began stays on "Ask about everything". */
export const OUTSIDE_ERROR_CODES = Object.freeze(['MODE_FIXED'] as const);
export type OutsideErrorCode = (typeof OUTSIDE_ERROR_CODES)[number];

export const codeChangedPayloadSchema = z.strictObject({ threadId, what: z.enum(['notes', 'actions', 'pull', 'preview', 'undo']) });
export type CodeChangedPayload = z.output<typeof codeChangedPayloadSchema>;
export const parseCodeChangedPayload = (p: unknown): Parsed<CodeChangedPayload> => readPayload(codeChangedPayloadSchema, p);
```

### `packages/shared/src/server-work.ts`: Devices, phone approvals, plans on a machine

```ts
import { z } from 'zod';
import { ACCOUNT_SIGN_IN_PROBLEMS, ACCOUNT_SIGN_IN_STATES } from './accounts.js';
import type { JobView } from './job.js';
import { certFingerprintSchema, pairingCodeSchema, type OwnServerView } from './own-server.js';

export const DEVICE_KINDS = ['desktop', 'phone'] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];
export const SERVER_CAN = ['approve', 'jobs', 'work', 'move', 'push'] as const;
/** What `GET /v1/about` answers. No such page: "Update Majarra on the server". */
export const serverAboutSchema = z.strictObject({ protocol: z.int().min(2), can: z.array(z.enum(SERVER_CAN)).max(SERVER_CAN.length) });
export type ServerAbout = z.output<typeof serverAboutSchema>;

const id = z.uuid();
const time = z.iso.datetime();
export const serverDeviceSchema = z.strictObject({ id, name: z.string().max(40), kind: z.enum(DEVICE_KINDS), pairedAt: time, lastSeenAt: time.nullable(), self: z.boolean() });
export type ServerDevice = z.output<typeof serverDeviceSchema>;

/** Longest text of one step the phone can read whole. */
export const PHONE_DETAIL_MAX = 512 * 1024;
export const phoneApprovalSchema = z.strictObject({
  id: z.string().min(1).max(128), threadId: id, chat: z.string().max(200), bot: z.string().max(40).nullable(),
  tool: z.string().max(200), summary: z.string().max(500), detail: z.string().max(PHONE_DETAIL_MAX),
  /** False in a list: `detail` is only the start, so there is no `seen` and nothing can be allowed yet. */
  whole: z.boolean(), risk: z.enum(['low', 'medium', 'high']), at: time, until: time,
  /** SHA-256 of the tool and the whole masked text. An answer must send it back. */
  seen: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
});
export type PhoneApproval = z.output<typeof phoneApprovalSchema>;

export const serverWorkRequestSchemas = {
  'ownServer.devices': z.strictObject({}),
  'ownServer.unpairDevice': z.strictObject({ deviceId: id }),
  'ownServer.addPhone': z.strictObject({}),
  'ownServer.setPhonePush': z.strictObject({ on: z.boolean() }),
  'machine.accounts': z.strictObject({ machineId: id }),
  'machine.signIn': z.strictObject({ machineId: id, accountId: id }),
  // Only for a job held as 'restored', and only when the person presses "Go on".
  'job.goOn': z.strictObject({ jobId: z.string().min(1).max(128) }),
} as const;

type Devices = { devices: ServerDevice[]; pushOn: boolean };
export interface ServerWorkResponses {
  'ownServer.devices': Devices;
  'ownServer.unpairDevice': Devices;
  'ownServer.addPhone': { address: string; code: string; fingerprint: string; expiresAt: string };
  'ownServer.setPhonePush': OwnServerView;
  'machine.accounts': { accounts: { accountId: string; name: string; engine: string; state: (typeof ACCOUNT_SIGN_IN_STATES)[number] }[] };
  'machine.signIn': { problem: (typeof ACCOUNT_SIGN_IN_PROBLEMS)[number] | null };
  'job.goOn': JobView;
}
export type ServerWorkChannel = keyof typeof serverWorkRequestSchemas;
/** What `POST /v1/pairing` answers. */
export const serverPairingSchema = z.strictObject({ code: pairingCodeSchema, fingerprint: certFingerprintSchema, expiresAt: time });
```

### `packages/shared/src/job-move.ts`: A job on the way to the server and back

```ts
import { z } from 'zod';
import { GOD_MODE_PHRASE_MAX, godPhraseMatches } from './god-mode.js';
import { JOB_ANSWER_MAX, JOB_ITEMS_MAX, jobViewSchema } from './job.js';
import { AVAILABLE_BOT_ENGINES, isBotModelId } from './bot.js';
import { type Parsed, readPayload } from './read-payload.js';
import { phoneApprovalSchema } from './server-work.js';

export const MOVE_STATES = ['waiting_turn', 'packing', 'sending', 'starting', 'there', 'returning', 'back', 'stopped', 'failed'] as const;
export type MoveState = (typeof MOVE_STATES)[number];
export const MOVE_FILES_MAX = 20_000;
export const MOVE_BYTES_MAX = 2 * 1024 ** 3;
export const MOVE_FILE_BYTES_MAX = 500 * 1024 ** 2;
export const SERVER_MOVE_ERROR_CODES = Object.freeze([
  'SERVER_MOVE_NOT_PAIRED', 'SERVER_MOVE_UPDATE_SERVER', 'SERVER_MOVE_NO_WORK_USER', 'SERVER_MOVE_ENGINE', 'SERVER_MOVE_TOO_BIG',
  'SERVER_MOVE_NO_SPACE', 'SERVER_MOVE_UNREACHABLE', 'SERVER_MOVE_BUSY', 'SERVER_MOVE_CHANGED', 'SERVER_MOVE_UNSURE',
] as const);
export type ServerMoveErrorCode = (typeof SERVER_MOVE_ERROR_CODES)[number];

const id = z.uuid();
const jobId = z.string().min(1).max(128);
const path = z.string().min(1).max(4_096);
const problem = z.enum(SERVER_MOVE_ERROR_CODES).nullable();
const bytes = z.int().min(0);
/** SHA-256 of what was shown: an answer counts for that text only. */
const seen = z.string().regex(/^[0-9a-f]{64}$/);

export const jobMoveSchema = z.strictObject({
  id, jobId, threadId: id, state: z.enum(MOVE_STATES), sentBytes: bytes, totalBytes: bytes,
  /** The job as the server last showed it. */
  job: jobViewSchema.nullable(),
  /** For the job's question, when it has one: `seen` of the answer. */
  blockSeen: seen.nullable(),
  approvals: z.array(phoneApprovalSchema).max(50), reachable: z.boolean(), problem,
  /** Files both sides changed: ours stayed at `path`, theirs is beside it at `as`. */
  kept: z.array(z.strictObject({ path, as: path })).max(500),
  notSaved: z.array(z.strictObject({ path, why: z.enum(['name', 'outside', 'locked']) })).max(500),
  applied: z.int().min(0), undo: id.nullable(), updatedAt: z.iso.datetime(),
});
export type JobMove = z.output<typeof jobMoveSchema>;

export const moveCheckSchema = z.strictObject({
  files: z.int().min(0), bytes,
  leftOut: z.array(z.strictObject({ path, why: z.enum(['rebuilt', 'secret', 'link', 'too_big']) })).max(500),
  roles: z.array(z.strictObject({ label: z.string().max(60), engine: z.string().max(64), ok: z.boolean(), why: z.string().max(64).nullable() })).max(12),
  missingApps: z.array(z.string().max(100)).max(20), problem,
});
export type MoveCheck = z.output<typeof moveCheckSchema>;

const moveId = z.strictObject({ moveId: id });
export const jobMoveRequestSchemas = {
  'serverMove.check': z.strictObject({ jobId }),
  'serverMove.start': z.strictObject({
    jobId, sendSecrets: z.array(path).max(100),
    standIn: z.strictObject({ engine: z.enum(AVAILABLE_BOT_ENGINES), model: z.string().refine(isBotModelId, { message: 'Not a model id' }) }).nullable(),
    god: z.strictObject({ minutes: z.union([z.literal(60), z.literal(240), z.literal(720), z.literal(4320)]), phrase: z.string().max(GOD_MODE_PHRASE_MAX).refine(godPhraseMatches, { message: 'Type the phrase' }) }).nullable(),
    /** End the turn that runs now instead of waiting for it. The server does that step again. */
    endTurn: z.literal(true).optional(),
  }),
  'serverMove.get': z.strictObject({ threadId: id }),
  'serverMove.bringBack': moveId,
  'serverMove.stop': moveId,
  'serverMove.keepHere': moveId.extend({ confirm: z.literal(true) }),
  'serverMove.undo': moveId,
  'serverMove.answer': z.union([
    z.strictObject({ moveId: id, approvalId: z.string().min(1).max(128), seen, choice: z.enum(['allow', 'deny']) }),
    z.strictObject({ moveId: id, seen, text: z.string().trim().min(1).max(JOB_ANSWER_MAX), approve: z.boolean().optional(), position: z.int().min(0).max(JOB_ITEMS_MAX).optional() }),
  ]),
} as const;

export interface JobMoveResponses {
  'serverMove.check': MoveCheck;
  'serverMove.start': JobMove;
  'serverMove.get': JobMove | null;
  'serverMove.bringBack': JobMove;
  'serverMove.stop': JobMove;
  'serverMove.keepHere': JobMove;
  'serverMove.undo': JobMove;
  'serverMove.answer': JobMove;
}
export type JobMoveChannel = keyof typeof jobMoveRequestSchemas;
export const parseServerMoveUpdatedPayload = (p: unknown): Parsed<JobMove> => readPayload(jobMoveSchema, p);
```

### `packages/shared/src/backup.ts`: The backup file

```ts
import { z } from 'zod';
import { type Parsed, readPayload } from './read-payload.js';

export const BACKUP_PASSPHRASE_MIN = 12;
export const BACKUP_ERROR_CODES = Object.freeze([
  'BACKUP_PASSPHRASE_SHORT', 'BACKUP_WRONG_PASSPHRASE', 'BACKUP_DAMAGED', 'BACKUP_NEWER', 'BACKUP_NO_SPACE', 'BACKUP_BUSY', 'BACKUP_NOT_A_BACKUP',
] as const);
export type BackupErrorCode = (typeof BACKUP_ERROR_CODES)[number];

const count = z.int().min(0);
const time = z.iso.datetime();
export const backupInfoSchema = z.strictObject({ madeAt: time, version: z.string().max(40), chats: count, bots: count, routines: count, projects: z.boolean() });
export type BackupInfo = z.output<typeof backupInfoSchema>;
export const backupStateSchema = z.strictObject({
  state: z.enum(['idle', 'making', 'made', 'picked', 'reading', 'read', 'restoring', 'failed']),
  doneBytes: count, totalBytes: count,
  /** The file's own name, never its path. */
  file: z.strictObject({ name: z.string().max(255), bytes: count, at: time }).nullable(),
  info: backupInfoSchema.nullable(),
  leftOut: z.array(z.strictObject({ name: z.string().max(400), why: z.enum(['sign_in', 'secret', 'this_pc_only', 'can_be_made_again']) })).max(500),
  problem: z.enum(BACKUP_ERROR_CODES).nullable(), lastMadeAt: time.nullable(),
  /** What a restore put aside, which "Bring back what I had" puts in place again. */
  before: z.strictObject({ at: time, bytes: count }).nullable(),
});
export type BackupState = z.output<typeof backupStateSchema>;

/** Never in a log, an error, an event or an answer. */
const passphrase = z.string().max(500);
export const backupRequestSchemas = {
  'backup.get': z.strictObject({}),
  'backup.cancel': z.strictObject({}),
  'backup.create': z.strictObject({ passphrase, projects: z.boolean() }),
  'backup.pick': z.strictObject({}),
  'backup.read': z.strictObject({ passphrase }),
  'backup.restore': z.strictObject({ confirm: z.literal(true) }),
  'backup.putBack': z.strictObject({ confirm: z.literal(true) }),
} as const;
export type BackupChannel = keyof typeof backupRequestSchemas;
export type BackupResponses = { [K in BackupChannel]: BackupState };
export const parseBackupUpdatedPayload = (p: unknown): Parsed<BackupState> => readPayload(backupStateSchema, p);
```

### `packages/shared/src/purchase.ts`: A purchase

```ts
import { z } from 'zod';

export const moneySchema = z.strictObject({ amount: z.number().finite().min(0).max(1_000_000), currency: z.string().regex(/^[A-Z]{3}$/) });
export type Money = z.output<typeof moneySchema>;
export const RENEWALS = ['no', 'monthly', 'yearly', 'unknown'] as const;
export const purchaseSchema = z.strictObject({
  what: z.string().trim().min(1).max(200), from: z.string().trim().min(1).max(120),
  /** null: the call does not say it plainly. */
  total: moneySchema.nullable(),
  renews: z.enum(RENEWALS),
});
export type Purchase = z.output<typeof purchaseSchema>;
export const PAYMENT_LINES_MAX = 500;
export const paymentLineSchema = z.strictObject({ payee: z.string().trim().min(1).max(200), amount: z.number().finite().positive().max(1_000_000), currency: moneySchema.shape.currency, for: z.string().trim().min(1).max(200) });
export type PaymentLine = z.output<typeof paymentLineSchema>;
```

### `packages/shared/src/extras.ts`: Handover leftovers

```ts
import { z } from 'zod';
import { ATTACH_NAME_MAX, ATTACH_THUMB_MAX, ATTACH_THUMB_PATTERN, type AttachPickResponse } from './attachments.js';
import type { PaymentLine, Purchase } from './purchase.js';

export const SCREENS_MAX = 24;
export const screenTileSchema = z.strictObject({
  id: z.uuid(), name: z.string().max(ATTACH_NAME_MAX), kind: z.enum(['screen', 'window']), thumb: z.string().max(ATTACH_THUMB_MAX).regex(ATTACH_THUMB_PATTERN),
});
export type ScreenTile = z.output<typeof screenTileSchema>;

const threadId = z.uuid();
export const extrasRequestSchemas = {
  'approval.purchase': z.strictObject({ approvalId: z.string().min(1).max(128) }),
  // Opens the address the job holds: the finished site, or the page a step is stuck at.
  'job.openPage': z.strictObject({ jobId: z.string().min(1).max(128), page: z.enum(['result', 'blocked']) }),
  'connection.check': z.strictObject({ id: z.string().min(1).max(64) }),
  'attach.screens': z.strictObject({}),
  'attach.screen': z.strictObject({ id: z.uuid() }),
  'app.about': z.strictObject({}),
  'app.openNews': z.strictObject({}),
  // threadId null: only whether the setting is on.
  'payments.batch': z.strictObject({ threadId: threadId.nullable() }),
  'payments.endBatch': z.strictObject({ threadId }),
  'settings.setPaymentBatch': z.strictObject({ on: z.boolean() }),
} as const;

export interface ExtrasResponses {
  /** `lines`: the card is one yes for many payments. */
  'approval.purchase': { purchase: Purchase | null; lines: PaymentLine[] | null };
  'job.openPage': { opened: boolean };
  'connection.check': { ok: true; tools: number; checkedAt: string } | { ok: false; problem: 'sign_in' | 'no_answer' | 'refused'; checkedAt: string };
  'attach.screens': { ok: true; screens: ScreenTile[] } | { ok: false; reason: 'permission' | 'none' };
  'attach.screen': AttachPickResponse;
  'app.about': { version: string; released: boolean; electron: string; os: string; arch: string; engines: { id: string; name: string; version: string | null }[] };
  'app.openNews': { opened: boolean };
  'payments.batch': { on: boolean; batch: { id: string; left: number; until: string } | null };
  'payments.endBatch': { ended: boolean };
  'settings.setPaymentBatch': { on: boolean };
}
export type ExtrasChannel = keyof typeof extrasRequestSchemas;
```

## 3. Edits to shared files

The lists in `channels.ts` are section 1; its other changes, and every other old file, are below. No old field changes its meaning, and every new field of an old shape is optional.

### `always-allow.ts`

```diff
--- a/packages/shared/src/always-allow.ts
+++ b/packages/shared/src/always-allow.ts
@@ -71,2 +71,4 @@ export interface AlwaysOfferResponse {
   scope: AllowScope | null;
+  /** The person may also answer this card by typing yes (approval.say). */
+  sayable?: true;
 }
```

### `audit.ts`

```diff
--- a/packages/shared/src/audit.ts
+++ b/packages/shared/src/audit.ts
@@ -23,2 +23,4 @@ export const AUDIT_KINDS = [
   'god_mode',
+  // A bot's proposal for its own setup: made, kept or declined.
+  'setup_change',
 ] as const;
```

### `channels.ts`

```diff
--- a/packages/shared/src/channels.ts
+++ b/packages/shared/src/channels.ts
@@ -70,3 +70,2 @@ export const IPC_CHANNEL_NAMES = Object.freeze([
   'usage.planValue',
-  'usage.setPlanPrice',
   'usage.refreshPrices',
@@ -464,2 +580,14 @@ export const TOOL_OUTPUT_CHANNEL = 'run.toolOutput';
 
+/** Main says here which parts of the person's work to read again: tasks, today, limits, triggers, setup, hooks. The preload exposes it as onWorkChanged. */
+export const WORK_CHANGED_CHANNEL = 'work.changed';
+
+/** Main says here which part of a coding chat to read again. The preload exposes it as onCodeChanged. */
+export const CODE_CHANGED_CHANNEL = 'code.changed';
+
+/** Main pushes a job on its way to or on the person's server here, at most once a second. The preload exposes it as onServerMoveUpdated. */
+export const SERVER_MOVE_UPDATED_CHANNEL = 'serverMove.updated';
+
+/** Main pushes how far a backup or a restore is here. The preload exposes it as onBackupUpdated. */
+export const BACKUP_UPDATED_CHANNEL = 'backup.updated';
+
 /** Channels main pushes on. The renderer never invokes them. */
@@ -481,2 +609,6 @@ export const IPC_PUSH_CHANNEL_NAMES = Object.freeze([
   TOOL_OUTPUT_CHANNEL,
+  WORK_CHANGED_CHANNEL,
+  CODE_CHANGED_CHANNEL,
+  SERVER_MOVE_UPDATED_CHANNEL,
+  BACKUP_UPDATED_CHANNEL,
 ] as const);
```

### `index.ts`

```diff
--- a/packages/shared/src/index.ts
+++ b/packages/shared/src/index.ts
@@ -28,2 +28,6 @@ export {
   TOOL_OUTPUT_CHANNEL,
+  WORK_CHANGED_CHANNEL,
+  CODE_CHANGED_CHANNEL,
+  SERVER_MOVE_UPDATED_CHANNEL,
+  BACKUP_UPDATED_CHANNEL,
   JOB_UPDATED_CHANNEL,
@@ -304,4 +308,2 @@ export {
   PLAN_VALUE_ENGINE,
-  PLAN_NAME_MAX,
-  PLAN_MONTHLY_USD_MAX,
   PRICE_SOURCE_KINDS,
@@ -324,4 +326,2 @@ export {
   type UsagePlanValueResponse,
-  type UsageSetPlanPriceRequest,
-  type UsageSetPlanPriceResponse,
   type UsageRefreshPricesResponse,
@@ -636,2 +636,3 @@ export {
   JOB_ITEM_STATUSES,
+  JOB_HELD,
   JOB_STATUSES,
@@ -1471 +1472,11 @@ export * from './chat-essentials.js';
 export * from './model-tools.js';
+export * from './read-payload.js';
+export * from './work.js';
+export * from './trigger.js';
+export * from './automation.js';
+export * from './code-workspace.js';
+export * from './server-work.js';
+export * from './job-move.js';
+export * from './backup.js';
+export * from './purchase.js';
+export * from './extras.js';
```

### `ipc.ts`

```diff
--- a/packages/shared/src/ipc.ts
+++ b/packages/shared/src/ipc.ts
@@ -1,2 +1,10 @@
 import { z } from 'zod';
+import { automationRequestSchemas } from './automation.js';
+import { backupRequestSchemas } from './backup.js';
+import { codeRequestSchemas } from './code-workspace.js';
+import { extrasRequestSchemas } from './extras.js';
+import { jobMoveRequestSchemas } from './job-move.js';
+import { serverWorkRequestSchemas } from './server-work.js';
+import { triggerRequestSchemas } from './trigger.js';
+import { workRequestSchemas } from './work.js';
 import { boardRequestSchemas } from './board.js';
@@ -281,2 +289,10 @@ export const ipcRequestSchemas = {
   ...modelToolsRequestSchemas,
+  ...workRequestSchemas,
+  ...triggerRequestSchemas,
+  ...automationRequestSchemas,
+  ...codeRequestSchemas,
+  ...serverWorkRequestSchemas,
+  ...jobMoveRequestSchemas,
+  ...backupRequestSchemas,
+  ...extrasRequestSchemas,
 } as const satisfies Record<IpcChannelName, z.ZodType>;
```

### `job.ts`

`what`, `from`, `renews` and `page` are said by the bot and checked by package 10. `held` and `waitsUntil` are set by main only.

```diff
--- a/packages/shared/src/job.ts
+++ b/packages/shared/src/job.ts
@@ -2,2 +2,3 @@ import { z } from 'zod';
 import { secretOk } from './paste.js';
+import { RENEWALS, purchaseSchema } from './purchase.js';
 
@@ -80,2 +81,4 @@ export const evidenceSchema = z.discriminatedUnion('kind', [
     contains: z.string().trim().min(1).max(SITE_CONTAINS_MAX).optional(),
+    /** A new address needs time: the step waits up to `hours`, then asks the person. Left out: it must be live now. */
+    hours: waitHours,
   }),
@@ -176,2 +179,7 @@ export type BlockKind = (typeof BLOCK_KINDS)[number];
 
+const httpsPage = z
+  .string()
+  .max(2000)
+  .refine((u) => /^https:\/\//i.test(u) && URL.canParse(u), 'https URL');
+
 /** What the bot may say it is blocked on: everything but the runner's own kinds. */
@@ -187,2 +195,8 @@ export const botBlockSchema = z.strictObject({
   total: z.strictObject({ amount: z.number().finite().min(0).max(1_000_000), currency: z.string().regex(/^[A-Za-z]{3}$/) }).optional(),
+  /** A payment block: what is bought, from whom, and whether it renews. */
+  what: purchaseSchema.shape.what.optional(),
+  from: purchaseSchema.shape.from.optional(),
+  renews: z.enum(RENEWALS).optional(),
+  /** The page it is stuck at. Main opens it, and only when the person presses. */
+  page: httpsPage.optional(),
 });
@@ -206,2 +220,6 @@ export const jobBlockSchema = z.strictObject({
   questions: clarifyQuestionsSchema.optional(),
+  /** A `purchase` block's exact purchase. */
+  purchase: purchaseSchema.optional(),
+  /** The page a `login`, `captcha` or `payment` block is stuck at. */
+  page: httpsPage.optional(),
 });
@@ -283,2 +301,3 @@ export type JobHelperView = z.infer<typeof jobHelperSchema>;
 
+export const JOB_HELD = ['moving', 'on_server', 'restored'] as const;
 export const jobViewSchema = z.strictObject({
@@ -300,2 +319,6 @@ export const jobViewSchema = z.strictObject({
   persist: z.boolean().optional(),
+  /** It waits for a plan's room until this time. */
+  waitsUntil: z.iso.datetime().optional(),
+  /** Not at work on this PC: it is on its way to the person's server, there, or came from a backup. */
+  held: z.enum(JOB_HELD).optional(),
   createdAt: z.string().max(64),
```

### `machine.ts`

Its message in `MACHINE_RULE_MESSAGES`: "This plan is not signed in on that machine".

```diff
--- a/packages/shared/src/machine.ts
+++ b/packages/shared/src/machine.ts
@@ -152,3 +152,3 @@ export type MachineCheck = z.output<typeof machineCheckSchema>;
 /** Refusals the machine.* channels answer with (besides NOT_FOUND). */
-export const MACHINE_ERROR_CODES = Object.freeze(['MACHINE_LIMIT', 'MACHINE_KEY_FILE'] as const);
+export const MACHINE_ERROR_CODES = Object.freeze(['MACHINE_LIMIT', 'MACHINE_KEY_FILE', 'MACHINE_NO_ACCOUNT_THERE'] as const);
 export type MachineErrorCode = (typeof MACHINE_ERROR_CODES)[number];
```

### `routine.ts`

```diff
--- a/packages/shared/src/routine.ts
+++ b/packages/shared/src/routine.ts
@@ -231,2 +231,4 @@ export const routineSchema = z.strictObject({
   notify: z.boolean(),
+  /** A bot's check-in: not in the Routines list. */
+  origin: z.literal('check_in').optional(),
   /** The thread the last firing used ('same' reuses it); null before the first firing. */
@@ -340,2 +342,4 @@ export const routineFiredPayloadSchema = z.strictObject({
   code: z.string().max(64).regex(/^[A-Z_]+$/).optional(),
+  /** A check-in that found nothing: no notice. */
+  quiet: z.literal(true).optional(),
   at: z.string().max(64),
```

### `terminal.ts`

```diff
--- a/packages/shared/src/terminal.ts
+++ b/packages/shared/src/terminal.ts
@@ -18,3 +18,3 @@ export const TERMINAL_READ_MAX = 64_000;
 /** Most terminals open at once, over all chats. */
-export const TERMINALS_MAX = 6;
+export const TERMINALS_MAX = 10;
```

### `thread.ts`

Response types only, one line for `ThreadSummary`.

```diff
--- a/packages/shared/src/thread.ts
+++ b/packages/shared/src/thread.ts
@@ -1,4 +1,9 @@
+import type { AutomationResponses } from './automation.js';
+import type { BackupResponses } from './backup.js';
 import type { BoardResponses } from './board.js';
 import type { ChatEssentialsResponses } from './chat-essentials.js';
+import type { CodeResponses } from './code-workspace.js';
+import type { ExtrasResponses } from './extras.js';
 import type { GodModeResponses } from './god-mode.js';
+import type { JobMoveResponses } from './job-move.js';
 import type { LibraryResponses } from './library.js';
@@ -6,4 +11,7 @@ import type { TeamEffort } from './model-team.js';
 import type { ModelToolsResponses } from './model-tools.js';
+import type { ServerWorkResponses } from './server-work.js';
 import type { SheetResponses } from './sheets.js';
 import type { OrchestraResponses, ReplyWhy } from './team-live.js';
+import type { TriggerResponses } from './trigger.js';
+import type { WorkResponses } from './work.js';
 import type { ApiEngineId, Bot, BotDeleteResponse, BotDraft, BotListResponse, ChatMode } from './bot.js';
@@ -122,3 +130,2 @@ import type {
   UsagePlanValueResponse,
-  UsageSetPlanPriceResponse,
   UsageRefreshPricesResponse,
@@ -154,2 +161,4 @@ export interface ThreadSummary {
   forkedFrom?: { threadId: string; messageId: string };
+  /** Another program on this PC began this chat. Its mode is fixed on "Ask about everything". */
+  outside?: { name: string };
 }
@@ -234,3 +243,4 @@ export interface ThreadForkResponse {
 export interface IpcResponses
-  extends ModelTeamResponses, MachineResponses, OrchestraResponses, BoardResponses, SheetResponses, LibraryResponses, ChatEssentialsResponses, ModelToolsResponses, GodModeResponses {
+  extends ModelTeamResponses, MachineResponses, OrchestraResponses, BoardResponses, SheetResponses, LibraryResponses, ChatEssentialsResponses, ModelToolsResponses, GodModeResponses,
+    WorkResponses, TriggerResponses, AutomationResponses, CodeResponses, ServerWorkResponses, JobMoveResponses, BackupResponses, ExtrasResponses {
   'settings.addNeverRule': AddAskRuleResponse;
@@ -299,3 +309,2 @@ export interface IpcResponses
   'usage.planValue': UsagePlanValueResponse;
-  'usage.setPlanPrice': UsageSetPlanPriceResponse;
   'usage.refreshPrices': UsageRefreshPricesResponse;
```

### `usage.ts`

`usage.setPlanPrice` goes, with the two fields only it filled. `accounts.*` keep their own `planName`.

```diff
--- a/packages/shared/src/usage.ts
+++ b/packages/shared/src/usage.ts
@@ -12,6 +12,2 @@ import type { IpcIssue } from './ipc.js';
 export const PLAN_VALUE_ENGINE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
-/** Plan value: longest plan name the person can type. */
-export const PLAN_NAME_MAX = 60;
-/** Plan value: highest monthly plan price accepted, in US dollars. */
-export const PLAN_MONTHLY_USD_MAX = 100_000;
 
@@ -67,8 +63,2 @@ export const usageRequestSchemas = {
   'usage.planValue': z.strictObject({}),
-  // Plan value: the plan's name and monthly price for one account, typed once; null clears.
-  'usage.setPlanPrice': z.strictObject({
-    engine: z.string().regex(PLAN_VALUE_ENGINE),
-    planName: z.string().trim().min(1).max(PLAN_NAME_MAX).nullable(),
-    monthlyUsd: z.number().min(0).max(PLAN_MONTHLY_USD_MAX).finite().nullable(),
-  }),
   // Plan value: fetch the latest list prices now, only when the person presses Refresh prices.
@@ -321,4 +311,3 @@ export const planValueModelSchema = z.strictObject({
  * what the runs themselves reported (a subscription reports little or nothing); listUsd sums the
- * priced models; unpricedTokens counts tokens of models no list names. The plan's name and
- * monthly price are the person's own, null until typed.
+ * priced models; unpricedTokens counts tokens of models no list names.
  */
@@ -326,4 +315,2 @@ export const planValueAccountSchema = z.strictObject({
   engine: z.string().regex(PLAN_VALUE_ENGINE),
-  planName: z.string().min(1).max(PLAN_NAME_MAX).nullable(),
-  monthlyUsd: z.number().min(0).max(PLAN_MONTHLY_USD_MAX).finite().nullable(),
   runs: tokens,
@@ -363,3 +350,2 @@ export const usageResponseSchemas = {
   }),
-  'usage.setPlanPrice': z.strictObject({ ok: z.literal(true) }),
   // The old list stays whenever a refresh fails; `changes` lists prices that moved for models
@@ -409,4 +395,2 @@ export type PlanValueAccount = z.output<typeof planValueAccountSchema>;
 export type UsagePlanValueResponse = z.output<(typeof usageResponseSchemas)['usage.planValue']>;
-export type UsageSetPlanPriceRequest = z.output<(typeof usageRequestSchemas)['usage.setPlanPrice']>;
-export type UsageSetPlanPriceResponse = z.output<(typeof usageResponseSchemas)['usage.setPlanPrice']>;
 export type UsageRefreshPricesResponse = z.output<(typeof usageResponseSchemas)['usage.refreshPrices']>;
```

### `worktree.ts`

```diff
--- a/packages/shared/src/worktree.ts
+++ b/packages/shared/src/worktree.ts
@@ -66,2 +66,4 @@ export const diffHunkSchema = z.strictObject({
   lines: z.array(diffLineSchema).max(WORKTREE_DIFF_LINES_MAX),
+  /** SHA-256 of the header and lines, which code.putBack sends back. */
+  hash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
 });
@@ -196,2 +198,4 @@ export const worktreeRequestSchemas = {
       .refine((t) => t.trim().length > 0, { message: 'Message is empty' }),
+    // Left out: everything. A renamed file needs both of its names.
+    paths: z.array(z.string().min(1).max(4_096)).min(1).max(WORKTREE_DIFF_FILES_MAX).optional(),
   }),
```

## 4. Requests and responses of old channels that grow

| Channel | Grows by | Who fills or reads it |
|---|---|---|
| `worktree.commit` | request `paths?` (1 to 300) | package 8 Task 3; refused until Task 10 |
| `worktree.diff` | each part `hash?`, always there once package 8 Task 3 is in | package 8 Task 3 |
| `terminal.open` | nothing in its shape; a chat with no git copy opens in the shared folder and `no_worktree` is no longer sent | package 8 Task 4 |
| `thread.list`, `thread.get` | `ThreadSummary.outside?` | package 8 Task 8 |
| `thread.setMode` | answers `MODE_FIXED` for a chat another program began | package 8 Task 10 |
| `approval.alwaysOffer` | `sayable?: true` | package 7 Task 6 |
| `job.*` answers and `job.updated` | `waitsUntil?`, `held?`, and in a block `purchase?`, `page?` | package 7 Task 3, package 9 Task 10, package 10 Task 1 |
| a job's plan and block, as the bot writes them | `site` proof `hours?`; block `what?`, `from?`, `renews?`, `page?`. The currency of a block's `total` may be small letters; it becomes `Money` in capitals | package 10 Tasks 1 and 2 |
| `routine.list`, `routine.fired` | `origin?`, `quiet?`. The Routines list leaves out rows with `origin` | package 7 Task 5 |
| `thread.send` and every channel that starts work in a chat | answers `BUSY` while its job is `moving` or `on_server` | package 9 Task 10 |
| `machine.*` | code `MACHINE_NO_ACCOUNT_THERE` | package 9 Task 11 |
| `usage.planValue` | loses `planName` and `monthlyUsd` | this commit |

## 5. Migrations v66 to v69

One file for each, `packages/core/src/store/schema-v<N>.ts`, added at the end of `MIGRATIONS` in `migrations.ts` in this order. Stage 0a is in before them, so a copy of `majarra.db` exists before the first of these runs. The server's database runs them too.

### v66 `work`

Package 7. Every event routine gets one trigger row with the old token (`secret` `old`, `is_schedule` 1), so it goes on working. The audit log is copied row by row, as v52 did it. Down removes check-in routines, since the older app would run them as ordinary ones.

```ts
import type { Migration } from './migrations.js';

/** Work and automations (2026-12-24): tasks, waits for a plan's room, triggers, setup proposals, hooks and check-ins. */
const auditTable = (name: string, kinds: string): string => `
CREATE TABLE ${name} (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN (${kinds})),
  thread_id TEXT,
  run_id TEXT,
  bot_id TEXT,
  room_id TEXT,
  summary TEXT NOT NULL CHECK (length(summary) <= 500)
) STRICT;`;
const auditTail = `
CREATE INDEX audit_event_thread ON audit_event(thread_id) WHERE thread_id IS NOT NULL;
CREATE TRIGGER audit_event_no_update BEFORE UPDATE ON audit_event BEGIN
  SELECT RAISE(ABORT, 'audit_event is append-only');
END;
CREATE TRIGGER audit_event_no_delete BEFORE DELETE ON audit_event BEGIN
  SELECT RAISE(ABORT, 'audit_event is append-only');
END;`;
const OLD_KINDS = `'tool_call', 'approval_decision', 'run_stop', 'secret_put', 'secret_delete', 'bot_change', 'room_change', 'routine_change', 'routine_run', 'job_change', 'god_mode'`;
const COLUMNS = 'id, at, kind, thread_id, run_id, bot_id, room_id, summary';

const up = `
CREATE TABLE task (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 3500),
  bot_id TEXT REFERENCES bot(id) ON DELETE SET NULL,
  thread_id TEXT REFERENCES thread(id) ON DELETE SET NULL,
  job_id TEXT REFERENCES goal_job(id) ON DELETE SET NULL,
  position REAL NOT NULL,
  turn_at TEXT,
  done_by_hand_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  removed_at TEXT
) STRICT;
CREATE UNIQUE INDEX task_job ON task(job_id) WHERE job_id IS NOT NULL;
CREATE INDEX task_place ON task(removed_at, position);
CREATE INDEX task_thread ON task(thread_id) WHERE thread_id IS NOT NULL;
CREATE INDEX task_bot ON task(bot_id) WHERE bot_id IS NOT NULL;

CREATE TABLE limit_wait (
  thread_id TEXT PRIMARY KEY REFERENCES thread(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('chat', 'job')),
  engine TEXT NOT NULL,
  until TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('waiting', 'ready')),
  problem TEXT,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE routine_trigger (
  id TEXT PRIMARY KEY,
  routine_id TEXT NOT NULL REFERENCES routine(id) ON DELETE CASCADE,
  address TEXT NOT NULL UNIQUE CHECK (length(address) = 22),
  source TEXT NOT NULL,
  name TEXT NOT NULL,
  filters_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(filters_json) AND length(filters_json) <= 4000),
  secret TEXT NOT NULL CHECK (secret IN ('made', 'pasted', 'none', 'old')),
  is_schedule INTEGER NOT NULL DEFAULT 0 CHECK (is_schedule IN (0, 1)),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  checked_at TEXT,
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX routine_trigger_routine ON routine_trigger(routine_id);
INSERT INTO routine_trigger (id, routine_id, address, source, name, secret, is_schedule, enabled, created_at)
  SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-8' || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
    id, lower(hex(randomblob(11))), json_extract(schedule_json, '$.source'), json_extract(schedule_json, '$.name'), 'old', 1, 1, created_at
  FROM routine WHERE json_extract(schedule_json, '$.kind') = 'event';

CREATE TABLE trigger_delivery (
  id INTEGER PRIMARY KEY,
  trigger_id TEXT NOT NULL REFERENCES routine_trigger(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  status TEXT NOT NULL,
  reason TEXT,
  twin_key TEXT,
  times INTEGER NOT NULL DEFAULT 1,
  run_id TEXT REFERENCES run(id) ON DELETE SET NULL
) STRICT;
CREATE INDEX trigger_delivery_log ON trigger_delivery(trigger_id, id);
CREATE INDEX trigger_delivery_twin ON trigger_delivery(trigger_id, twin_key) WHERE twin_key IS NOT NULL;
CREATE INDEX trigger_delivery_run ON trigger_delivery(run_id) WHERE run_id IS NOT NULL;

CREATE TABLE bot_setup_proposal (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bot(id) ON DELETE CASCADE,
  thread_id TEXT REFERENCES thread(id) ON DELETE SET NULL,
  change_json TEXT NOT NULL CHECK (json_valid(change_json)),
  was_json TEXT NOT NULL CHECK (json_valid(was_json)),
  why TEXT NOT NULL CHECK (length(why) <= 500),
  outside INTEGER NOT NULL CHECK (outside IN (0, 1)),
  status TEXT NOT NULL CHECK (status IN ('pending', 'kept', 'declined')),
  created_at TEXT NOT NULL,
  decided_at TEXT
) STRICT;
CREATE INDEX bot_setup_proposal_bot ON bot_setup_proposal(bot_id, status);
CREATE INDEX bot_setup_proposal_thread ON bot_setup_proposal(thread_id) WHERE thread_id IS NOT NULL;

CREATE TABLE hook (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  event TEXT NOT NULL,
  shell TEXT NOT NULL CHECK (shell IN ('bash', 'powershell')),
  command TEXT NOT NULL CHECK (length(command) BETWEEN 1 AND 2000),
  confirmed_hash TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE hook_run (
  id INTEGER PRIMARY KEY,
  hook_id TEXT NOT NULL REFERENCES hook(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  status TEXT NOT NULL,
  code INTEGER,
  tail TEXT NOT NULL DEFAULT '' CHECK (length(tail) <= 2000)
) STRICT;
CREATE INDEX hook_run_hook ON hook_run(hook_id, id);

CREATE TABLE today_aside (key TEXT PRIMARY KEY, at TEXT NOT NULL) STRICT;
ALTER TABLE routine ADD COLUMN origin TEXT CHECK (origin IS NULL OR origin = 'check_in');
CREATE UNIQUE INDEX routine_check_in ON routine(bot_id) WHERE origin = 'check_in';
${auditTable('audit_event_v66', `${OLD_KINDS}, 'setup_change'`)}
INSERT INTO audit_event_v66 (${COLUMNS}) SELECT ${COLUMNS} FROM audit_event ORDER BY id;
DROP TABLE audit_event;
ALTER TABLE audit_event_v66 RENAME TO audit_event;
${auditTail}
`;

const down = `
${auditTable('audit_event_v65', OLD_KINDS)}
INSERT INTO audit_event_v65 (${COLUMNS}) SELECT ${COLUMNS} FROM audit_event WHERE kind <> 'setup_change' ORDER BY id;
DROP TABLE audit_event;
ALTER TABLE audit_event_v65 RENAME TO audit_event;
${auditTail}
DELETE FROM routine WHERE origin = 'check_in';
DROP INDEX routine_check_in;
ALTER TABLE routine DROP COLUMN origin;
DROP TABLE today_aside;
DROP TABLE hook_run;
DROP TABLE hook;
DROP TABLE bot_setup_proposal;
DROP TABLE trigger_delivery;
DROP TABLE routine_trigger;
DROP TABLE limit_wait;
DROP TABLE task;
`;

export const SCHEMA_V66: Migration = { version: 66, name: 'work', up, down };
```

### v67 `code-workspace`

Package 8. `sure_json` is a JSON list of paths, null for a turn from before. `turn_undo.run_id` is null for "put back from where the copy started". A trigger takes the undo rows of a git copy away with the copy, because their trees go with it. `outside_chat` has no foreign key to `outside_client`: removing a tool must never make its chats ordinary ones.

```ts
import type { Migration } from './migrations.js';

/** Code workspace (2026-12-24): undo for one reply, notes, actions, pull requests, chats of other tools, imports. */
const up = `
ALTER TABLE worktree_turn ADD COLUMN before_kind TEXT NOT NULL DEFAULT 'guessed' CHECK (before_kind IN ('exact', 'late', 'guessed'));
ALTER TABLE worktree_turn ADD COLUMN sure_json TEXT CHECK (sure_json IS NULL OR json_valid(sure_json));

CREATE TABLE folder_turn (
  run_id TEXT PRIMARY KEY REFERENCES run(id) ON DELETE CASCADE,
  thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  before_id TEXT NOT NULL,
  after_id TEXT NOT NULL,
  files INTEGER NOT NULL CHECK (files >= 0),
  alone INTEGER NOT NULL CHECK (alone IN (0, 1)),
  sure_json TEXT CHECK (sure_json IS NULL OR json_valid(sure_json)),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX folder_turn_thread ON folder_turn(thread_id, created_at);

CREATE TABLE turn_undo (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  run_id TEXT,
  place TEXT NOT NULL CHECK (place IN ('copy', 'folder')),
  was TEXT NOT NULL,
  became TEXT NOT NULL,
  paths_json TEXT NOT NULL CHECK (json_valid(paths_json)),
  created_at TEXT NOT NULL,
  reverted_at TEXT
) STRICT;
CREATE INDEX turn_undo_thread ON turn_undo(thread_id, created_at);
CREATE TRIGGER turn_undo_copy_gone AFTER DELETE ON thread_worktree BEGIN
  DELETE FROM turn_undo WHERE thread_id = OLD.thread_id AND place = 'copy';
END;

CREATE TABLE diff_note (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  run_id TEXT,
  path TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('old', 'new')),
  line INTEGER NOT NULL CHECK (line >= 1),
  line_text TEXT NOT NULL,
  text TEXT NOT NULL,
  author TEXT NOT NULL CHECK (author IN ('person', 'bot')),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX diff_note_thread ON diff_note(thread_id);

CREATE TABLE project_action (
  id TEXT PRIMARY KEY,
  repo_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('setup', 'run', 'test', 'clean', 'other')),
  name TEXT NOT NULL,
  command TEXT NOT NULL,
  on_copy INTEGER NOT NULL DEFAULT 0 CHECK (on_copy IN (0, 1)),
  position INTEGER NOT NULL,
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX project_action_repo ON project_action(repo_key, position);

CREATE TABLE chat_pull (
  thread_id TEXT PRIMARY KEY REFERENCES thread(id) ON DELETE CASCADE,
  owner TEXT NOT NULL,
  repo TEXT NOT NULL,
  number INTEGER NOT NULL CHECK (number >= 1),
  watching INTEGER NOT NULL DEFAULT 0 CHECK (watching IN (0, 1)),
  fix INTEGER NOT NULL DEFAULT 0 CHECK (fix IN (0, 1)),
  tries INTEGER NOT NULL DEFAULT 0,
  seen_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(seen_json)),
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE outside_client (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_used_at TEXT
) STRICT;
CREATE TABLE outside_chat (
  thread_id TEXT PRIMARY KEY REFERENCES thread(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  client_name TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX outside_chat_client ON outside_chat(client_id);

CREATE TABLE imported_chat (
  thread_id TEXT PRIMARY KEY REFERENCES thread(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('claude_code', 'codex')),
  source_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (source, source_id)
) STRICT;
`;

const down = `
DROP TABLE imported_chat;
DROP TABLE outside_chat;
DROP TABLE outside_client;
DROP TABLE chat_pull;
DROP TABLE project_action;
DROP TABLE diff_note;
DROP TRIGGER turn_undo_copy_gone;
DROP TABLE turn_undo;
DROP TABLE folder_turn;
ALTER TABLE worktree_turn DROP COLUMN sure_json;
ALTER TABLE worktree_turn DROP COLUMN before_kind;
`;

export const SCHEMA_V67: Migration = { version: 67, name: 'code-workspace', up, down };
```

### v68 `server-moves`

Package 9. `job_move_open` allows one open move for a job. `end_there` is set by "Keep it here": the server's copy is still to be stopped, also after the row is `stopped`.

```ts
import type { Migration } from './migrations.js';

/** Your server and phone (2026-12-24). The PC's database and the server's both use it. */
const up = `
ALTER TABLE goal_job ADD COLUMN held TEXT CHECK (held IS NULL OR held IN ('moving', 'on_server', 'restored'));

CREATE TABLE job_move (
  id TEXT PRIMARY KEY,
  side TEXT NOT NULL CHECK (side IN ('pc', 'server')),
  job_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  there_job_id TEXT,
  state TEXT NOT NULL CHECK (state IN ('waiting_turn', 'packing', 'sending', 'starting', 'there', 'returning', 'back', 'stopped', 'failed')),
  base_hash TEXT,
  problem TEXT,
  undo_id TEXT,
  end_there INTEGER NOT NULL DEFAULT 0 CHECK (end_there IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX job_move_open ON job_move(job_id) WHERE state NOT IN ('back', 'stopped', 'failed');
CREATE INDEX job_move_thread ON job_move(thread_id, created_at);

CREATE TABLE server_nonce (id TEXT PRIMARY KEY, until INTEGER NOT NULL) STRICT;
CREATE TABLE server_request (
  device_id TEXT NOT NULL,
  key TEXT NOT NULL,
  answer_json TEXT NOT NULL CHECK (json_valid(answer_json)),
  created_at TEXT NOT NULL,
  PRIMARY KEY (device_id, key)
) STRICT;
`;

const down = `
DROP TABLE server_request;
DROP TABLE server_nonce;
DROP TABLE job_move;
ALTER TABLE goal_job DROP COLUMN held;
`;

export const SCHEMA_V68: Migration = { version: 68, name: 'server-moves', up, down };
```

### v69 `chat-apps-off`

Package 10.

```ts
import type { Migration } from './migrations.js';

/** Apps the person turned off in one chat (2026-12-24). It was kept in memory only. */
const up = `
CREATE TABLE chat_app_off (
  thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  app_id TEXT NOT NULL CHECK (length(app_id) BETWEEN 1 AND 128),
  PRIMARY KEY (thread_id, app_id)
) STRICT, WITHOUT ROWID;
`;

const down = `
DROP TABLE chat_app_off;
`;

export const SCHEMA_V69: Migration = { version: 69, name: 'chat-apps-off', up, down };
```

## 6. Handlers and errors

**Handler files** (new, `apps/desktop/main/src/`), each `xHandlers(notYet)` returning `Pick<IpcHandlers, XChannel>` by `Object.fromEntries` over the keys of its request schemas. `handlers.ts` spreads each at both places.

| File | Channels | Real in |
|---|---|---|
| `work-handlers.ts` | `workRequestSchemas` | package 7 Task 9 |
| `trigger-handlers.ts` | `triggerRequestSchemas` | package 7 Task 9 |
| `automation-handlers.ts` | `automationRequestSchemas` | package 7 Task 9 |
| `code-handlers.ts` | `codeRequestSchemas` | package 8 Task 10 |
| `server-handlers.ts` | `serverWorkRequestSchemas`, `jobMoveRequestSchemas` | package 9 Tasks 3, 8 (`job.goOn`), 10, 11 |
| `backup-handlers.ts` | `backupRequestSchemas` | package 9 Task 8 |
| `extras-handlers.ts` | `extrasRequestSchemas` | package 10 Tasks 1, 3, 5, 8, 9 |

**Old handlers that must refuse a new field now** (`throw new NotImplementedError(channel)`): `worktree.commit` when `paths` is there, lifted by package 8 Task 10. The test `an old channel never ignores a new field` gains this row. Nothing else new is asked of an old channel.

**Error codes** (`IpcResponseErrorCode` in `ipc-router.ts`, one class and one `Record<Code, string>` of plain messages for each group, as `BotRuleError`):

| Codes | Class | Meaning |
|---|---|---|
| `TASK_NEEDS_BOT`, `TASK_HAS_QUESTION`, `TASK_WORKING`, `TASK_LIMIT` | `WorkRuleError` | no bot to start with; its question comes first; stop it first; 500 tasks are there |
| `TRIGGER_LIMIT`, `TRIGGER_IS_SCHEDULE`, `PORT_TAKEN` | `WorkRuleError` | 10 on one routine; the routine runs on this alone; another program has the port, or Windows keeps it (`EACCES`) |
| `CLIPBOARD_EMPTY`, `SECRET_SHAPE`, `VAULT_CLOSED` | `WorkRuleError` | nothing to paste; it does not look like that service's secret; no secure storage |
| `CHECK_IN_NEEDS_CAP` | `WorkRuleError` | a bot on an API key needs a daily cap first |
| `HOOK_CHANGED`, `HOOK_SHELL` | `WorkRuleError` | not what the person confirmed; written for the other shell |
| `API_FILE_UNUSABLE`, `API_NAME_TAKEN`, `NETWORK_READ_ONLY`, `NETWORK_SHAPE` | `WorkRuleError` | the file cannot be used; that short name is taken; set by the company; not a host, or a proxy with a password in it |
| `BUNDLE_INVALID`, `BUNDLE_SECRET` | `WorkRuleError` | not a bundle; something in it looks like a secret |
| `MODE_FIXED` | `OutsideRuleError` | a chat another program began stays on "Ask about everything" |
| `SERVER_MOVE_NOT_PAIRED`, `_UPDATE_SERVER`, `_NO_WORK_USER`, `_ENGINE`, `_TOO_BIG`, `_NO_SPACE`, `_UNREACHABLE`, `_BUSY`, `_CHANGED`, `_UNSURE` | `ServerMoveRuleError` | in `job-move.ts`. `_UNSURE`: "start" was sent and nobody answered, so the job stays held |
| `BACKUP_PASSPHRASE_SHORT`, `_WRONG_PASSPHRASE`, `_DAMAGED`, `_NEWER`, `_NO_SPACE`, `_BUSY`, `_NOT_A_BACKUP` | `BackupRuleError` | in `backup.ts` |
| `MACHINE_NO_ACCOUNT_THERE` | `MachineRuleError`, which exists | this plan is not signed in on that machine |

Core throws its own `ServerMoveError` and `BackupError` with the same codes; the handler file turns them into the class of the router. A `problem` in an answer is not an error: the call worked and says what stands in the way. `NOT_FOUND`, `BUSY`, `SECRET_IN_TEXT` and `ENGINE_NOT_UNATTENDED` keep their meaning.

**Paste guard:** `guardWords(text, secretOk)` is also called by `task.create`, `task.update` and `code.addNote`. `code.addNote`, `checkIn.set` and `hook.save` have no `secretOk`: words that look like a secret are refused there.

## 7. The lists and tests this commit updates

- **Shared:** section 2 and 3; tests `channels.test.ts`, `ipc.test.ts`, `clipboard.test.ts` where they count, `usage-plan-value.test.ts` and `usage-ipc.test.ts` for what left, and new `work`, `trigger`, `automation`, `code-workspace`, `server-work`, `job-move`, `backup`, `purchase`, `extras` tests: one good and one bad payload for each channel, an extra key refused, each push parser.
- **Core:** the four schema files, `migrations.ts`; `ledger/plan-value.ts` loses `setPlan` and stops reading `plan_price`; `index.ts` gains `export * from` for new empty barrels `tasks/index.ts`, `automation/index.ts`, `outside/index.ts`, `imports/index.ts`, `backup/index.ts` and `jobs/move/index.ts`, so a package exports from its own. Tests: `store/feature-migrations-2.test.ts` (up, down, up, foreign keys, the backfill of event routines, the audit log) and `ledger/plan-value.test.ts`.
- **Main:** `preload-api.ts` (four `onX`), `run-events.ts` (four senders), `ipc-router.ts`, `handlers.ts` and `main.ts` (only `usage.setPlanPrice` out), the seven handler files; tests `ipc-router.test.ts`, `preload-api.test.ts`, `handlers.test.ts`, `price-refresh.test.ts`.
- **Renderer:** `bridge.ts` (`BRIDGE_CHANNELS`, four `onX`, its own `AUDIT_KINDS`, `usage.setPlanPrice` and the two fields out), `featureRequests.ts` by hand from section 2, `usage/planValue.ts` and its tests, `logbook/model.ts` (`setup_change`: tag `logTagSetup` "Setup", icon `planet`), `mockBridge.ts` (one line for each of `mock/work.ts`, `mock/code.ts`, `mock/server.ts`, `mock/extras.ts`, a `MockPackage` that answers `refuse('NOT_IMPLEMENTED')`), `mock/packages.ts` (`MockPush` + `work.changed`, `code.changed`, `serverMove.updated`, `backup.updated`), `renderer/test/bridge.test.ts`.
- **`e2e/bridge-contract.ts`:** `EXPECTED_CHANNELS` and `EXPECTED_BRIDGE_KEYS` (kept sorted).

Checks: `pnpm -r typecheck`, `pnpm lint`, vitest in shared, core, main, renderer and e2e.

**Frozen after this commit:** everything in section 2, every shared file in section 3, `schema-v66.ts` to `schema-v69.ts`, `migrations.ts`, `bridge.ts`, `featureRequests.ts`, `mockBridge.ts`, `mock/packages.ts`, `preload-api.ts`, `run-events.ts`, `e2e/bridge-contract.ts`. Not frozen: `shared/src/voice.ts` (package 10 Task 6).

## 8. Mount commit

One builder, after this commit and after the screens of packages 1 to 6 are on. It adds each slot with a placeholder component in the package's own folder, so later no package edits a shell file. An entry is hidden while its flag is `false`; the package turns it on in its last commit. Flags: `tasks/ready.ts` `TASKS_READY` (7), `code/ready.ts` `CODE_READY` (8), `move/ready.ts` `MOVE_READY` (9, all of its screens), `about/ready.ts` `EXTRAS_READY` (10).

| Where | What it gains | Component, owner |
|---|---|---|
| `screens.ts`, `shell/{sidePlaces,Screens,useNavigation}` | the side place `tasks` above `routines` | `tasks/TasksScreen` 7 |
| `palette/appCommands.ts` | Tasks, Today, New task 7; Make a backup 9 | |
| `shell/workPanelStore.ts`, `WorkPanel.tsx` | tabs `preview` and `pulls` after `terminal`, shown for a chat with a git copy or a running action | `code/PreviewPanel`, `code/PullList` 8 |
| `chat/ReplyActions.tsx` | `<UndoReply threadId runId>` | `code/UndoReply` 8 |
| `chat/ChatHead.tsx` | `<OutsideMark thread>`; the machine's name when it is not this PC | `chat/OutsideMark` 8, `settings/MachineName` 9 |
| `chat/ChatNotes.tsx`, top to bottom | `<MoveStrip threadId>`, `<LimitNote threadId>`, `<SetupProposal threadId>`, `<BatchLeft threadId>` | `move/` 9, `today/` 7, `automation/` 7, `approval/BatchLeft` 10 |
| `chat/Composer.tsx` | `sayYes(threadId, text)` before a send while one card is docked; the words of a chat that works on the server | `today/sayYes.ts` 7, `move/useMove` 9 |
| `chat/PlusMenu.tsx` | `...machinesPlus(ctx)` at the end; the screenshot entry stays where it is | `settings/machinesPlus.ts` 9 |
| `jobs/JobPanel.tsx` | `<JobWait job>`, `<MoveButton job>`, `<MoveStrip threadId>`, `<HeldJob job>` | `today/JobWait` 7, `move/` 9 |
| `bots/BotEditor.tsx` | `<CheckIn botId>` | `automation/CheckIn` 7 |
| `settings/SettingsScreen.tsx` | group Automation: Triggers, Hooks, API plugins, Network rules, Bundles; in General: Backup, and About as the last one | `triggers/`, `automation/` 7, `settings/BackupSection` 9, `about/AboutSection` 10 |
| `connections/ConnectionsScreen.tsx` | "Use Majarra from other tools", "Bring in chats" | `connections/{OtherToolsSection,ImportSection}` 8 |

After the mount commit only package 10 edits `JobPanel.tsx`, `chat/JobAsk.tsx`, `chat/ResultCard.tsx`, `approval/`, `chat/useAttachments.tsx` and `chat/usePlusSections.ts`; nobody edits the others of this table without the mount builder. Escape keeps its one order: an open menu or dialog, a drag (also a task card), picking in the preview, the voice, then what it does today.

## 9. Who owns which file

**Lanes.** One builder at a time in a lane; a lane's files are edited by nobody else in that stage.

| Lane | Files | Order of tasks |
|---|---|---|
| **Jobs** | `core/src/routines/scheduler.ts`, `jobs/{job-runner,job-store,job-protocol,evidence,site-check}.ts`, `followups/limit-waits.ts` | 7.3, `hold` and `release` of 9.10, jobs half of 10.1, 10.2 |
| **Policy** | `core/src/policy/**`, `bots/setup-proposals.ts` | policy half of 10.1, 7.6, `#inScope` for 8.8, then in Stage 2 10.9 |
| **Coding** | `core/src/coding/{worktree-manager,worktree-turns,folder-snapshots,turn-undo,turn-sure,folder-turns,diff-notes,review-notes,change-text}.ts`, `store/chat-erase.ts` | 8.1, 8.2, 8.3 |
| **Terminals and pulls** | `core/src/coding/{terminal-manager,project-actions,loopback-address,github-pulls,pull-watch}.ts`, `main/src/{terminals,pulls}.ts` | 8.4, 8.6, 8.7, in Stage 2 8.5 |
| **Outside** | `core/src/mcp/{mcp-bridge,http-rpc,tool-relay}.ts`, `core/src/outside/`, `orchestrator/orchestrator.ts`, `store/threads.ts`, `machines/**`, `engines/claude/claude-adapter.ts`, `main/src/{outside,machines}.ts`, `jobs/evidence-place.ts` | 8.8 (`http-rpc.ts` first), 8.9, 9.11, 9.12 |
| **Server** | `apps/server/**` but not `smoke/`, `core/src/own-server/`, `core/src/backup/`, `core/src/jobs/move/`, `.github/workflows/ci.yml` | 9.3 and 9.4 side by side, 9.7, 9.9; in Stage 2 9.5, 9.6, 9.10, 9.8 |
| **Small** | `core/src/automation/`, `workspace-tools/command-runner.ts`, `main/src/{api-plugins,network-rules,connections,screen-shots,auto-update,electron-updater-adapter,voice}.ts`, `core/src/mcp/connector-tools.ts`, `core/src/voice/`, `shared/src/voice.ts`, `.github/workflows/{release,nightly-connectors}.yml` | 7.7, 7.8, 10.3, 10.5, 10.6, 10.7 |
| **Automations** (Stage 2) | `core/src/tasks/`, `routines/**` but not `scheduler.ts`, `jobs/wait-inbox.ts`, `foresight/{check-in,today}.ts` | 7.2, 7.4, 7.5 |
| **Main** (Stage 3) | `main.ts`, `handlers.ts`, `ipc-router.ts`, the seven handler files, `chat-delete.ts`, `kill-switch.ts`, `inbound.ts`, `wait-sources.ts`, `fake-script.ts`, `e2e-hooks.ts`, `core/src/engines/fake-engine.ts` | 7.9, 8.10, the main halves of 9.8, 9.10, 9.11 and of package 10 |

(`7.3` is package 7 Task 3.) In the renderer each package owns its folders: 7 `tasks/`, `today/`, `triggers/`, `automation/`, `routines/RoutineEditor.tsx`, `galaxy/HomeLists.tsx`, `shell/needsYou.ts`; 8 `code/`, `browser/BrowserPanel.tsx`, `connections/{OtherTools,Import}Section.tsx`, `chat/OutsideMark.tsx`; 9 `move/`, `settings/{BackupSection,MachinesSection,MachineAccounts,MachineName,machinesPlus,backup}`, `connections/{OwnServerSection,ServerDevices,AddPhone}.tsx`, `apps/server/src/phone/`; 10 `about/`, `approval/`, `connections/{ConnectedApps.tsx,gallery/}`, `chat/{ScreenPicker,JobAsk,ResultCard}.tsx`, `jobs/JobPanel.tsx`, `galaxy/{layout,model}.ts`, `settings/VoiceSection.tsx`, the setting for batches. Each package owns its own `mock/` file.

**Files several tasks name, and who really edits them:**

- `main.ts`, `handlers.ts`, `chat-delete.ts`, `kill-switch.ts`: only the main lane, whatever a task's file list says. An earlier task delivers a `createX(deps)` in its own file and tests that.
- `orchestrator.ts`: 8.8 (`#levelFor`) in Stage 1, then 9.10 (`held`) in Stage 2. `store/threads.ts`: 8.8, 8.9, then 10.4 (a fork copies `chat_app_off`) in Stage 2.
- `folder-snapshots.ts`: only the Coding lane. Its first commit exports `REBUILT`, which 9.9 uses.
- `scheduler.ts`: only 7.3, which also exports `DueSource`. 8.7 and 7.4 give an object of that shape and do not edit the file.
- `core/src/mcp/catalogue/catalogue.ts` and the gallery: 10.2, then 10.3.
- `mcp/chat-tools.ts`: 10.4. `package.json` of the renderer: 8.12.

**Shared parts, built once:**

| Part | Built by | Used by |
|---|---|---|
| `copyBeforeMigrating`, `openSafetyCopy`, `pauseEverything` | 9.1 | app and server start, 9.8; handover section 4 |
| `DueSource`, `LimitWaits`, `mayGoOnAlone` | 7.3 | tasks, chats, goals, triggers by mail, 8.7, the server (9.5) |
| `JobRunner.hold` and `release`, `Orchestrator` option `held` | Jobs lane, 9.10 | moves, restore, tasks, Today |
| `handleRpc(message, signal, context, { tools, name, version })` in `mcp/http-rpc.ts` | 8.8, first step | the bridge, the server for other tools, the relay (9.11) |
| move aside, hash, put in place (`replaceIfSame(file, expectedHash, next)` in `coding/turn-undo.ts`) | 8.1 | 8.2, 8.3, 9.9 |
| `secretFile(name)` in `backup/contents.ts` | 9.7 | 9.9 |
| `readPurchase`, `PurchaseGrants` | 10.1 | goals, God mode, the cards, 10.9 |
| `readSay`, `PolicyEngine.sayable` | 7.6 | the composer only |
| `chat has read outside text` (the mark that exists) | exists | triggers, imports, other tools, picked parts, chats back from the server |

**The order the policy judges in** stays that of the first contract. Two new things stand in it: a tool that runs code (`runsCode`) asks at every level and is parked by God mode's judge; a purchase grant and a batch line are looked at last of all, only for the ask that is left for `spend`, and only outside God mode.

## 10. New dependencies

| Package | Where | Licence | Size | Why not without it |
|---|---|---|---|---|
| `@xterm/addon-search` 0.16.0 | renderer, added in package 8 Task 12 with its notice | MIT | 839 KB unpacked, no dependencies | finding text over wrapped lines and wide characters means reading xterm's buffer again by hand |

Nothing else is added. Backup, moves, triggers and the server for other tools use Node's own modules.

## 11. Build order

**Stage 0a.** Package 9 Task 1 alone (the copy of `majarra.db`). Released with or before the first build that has v59 or later.
**Stage 0. This commit.** One builder.
**Stage 0b. The mount commit.** One builder; it can run beside Stage 1.

**Stage 1, core, seven builders side by side**

| Builder | Tasks, in order |
|---|---|
| Jobs | 7.3; `hold` and `release` (9.10); the jobs half of 10.1; 10.2 |
| Policy | the policy half of 10.1; 7.6; `#inScope` (8.8) |
| Coding | 8.1, 8.2, 8.3 |
| Terminals and pulls | 8.4, 8.6, 8.7 |
| Outside | 8.8, 8.9, 9.11, 9.12 |
| Server (two may share it: `apps/server` and core) | 9.3, 9.4; 9.7, 9.9 |
| Small | 7.7, 7.8, 10.3, 10.5, 10.6, 10.7 |

9.9 starts once Coding has 8.1 in; 10.2's catalogue part comes before 10.3.

**Stage 2, core on top of it, five builders**

| Builder | Tasks, in order |
|---|---|
| Automations | 7.2, 7.4, 7.5 |
| Terminals and pulls | 8.5 |
| Server | 9.5, 9.6, 9.10 (with `held` in `orchestrator.ts`) |
| Backup | 9.8, its own files |
| Policy | 10.9 core, then 10.4 |

**Stage 3. Main wiring, one builder:** 7.9, 8.10, then what is left of 9.8, 9.10, 9.11 and package 10. The order in `main.ts`: safety copy, restore at start, stores, `LimitWaits`, scheduler with its sources, triggers and receiver, `JobRunner`, tasks, moves (each held job asks its server first), `jobs.resume()`, the server for other tools, `scheduler.start()`. Stop all reaches: limit waits, hooks, tasks that wait, held trigger calls, actions, preview, grants and batches, chats of other tools, and the person's server.

**Stage 4, screens, side by side on the mock,** after 0b: 7.10 to 7.12; 8.11 to 8.15; 9.13 (needs 9.6), 9.14, 9.15; the screens of 10.1, 10.3, 10.5, 10.8, 10.9. They may start while Stage 3 runs; their last check needs real main.

**Stage 5. Finish.** 7.13, 8.16, 9.16, the documents of 10.8; the whole Electron run, new Windows baselines, the owner's list. Turn a flag on only when its package's e2e is green.

Two parts can ship by themselves: undo (8.1, 8.2, 8.10, 8.11), and triggers with their screen (7.3, 7.4, 7.9, 7.12). 9.4 and 9.5 are released only together with 9.13. If only one thing can go first after Stage 0: 7.3, which five others stand on.

## 12. What this container cannot prove

- That these shapes compile in core, main and the renderer: only `packages/shared` was checked. The builder of this commit runs the whole type check.
- The migrations on a real profile of the owner. Stage 0a makes the copy; open it with the new build first.
- Anything on Windows: held files during undo, restore and return, `cmd.exe` and ConPTY trees, PowerShell hooks, reserved ports, the Job Object script. windows-latest, then the owner's PC.
- Anything with a real account, card, phone, server or vendor tool. Each plan lists its own, and the step stays with the owner.
- That real CLIs always ask when a chat is on "Ask about everything" (`ask_always`). The server for other tools rests on it, so its switch stays off by default until the owner has seen it once with a signed-in Claude Code.
