# Contract: pending approvals survive thread switch and reload

Owner of this doc: Architect. Implements: **P1-B9** (Backend, main side) and **P1-F2c** part 2 (Frontend, chat view).
Fixes Reviewer's MAJOR on #35: pending approvals only lived in the renderer, so a thread switch or reload dropped the card and the run stayed busy until the 5-minute timeout denied it.
Based on main `6b2cbdf`.

## Source of truth

- `PolicyEngine.#pending` in main (in memory) is the only source of truth for "is this approval still open".
- A renderer reload does not restart main, so the run, its timer and its pending entry all survive. The renderer just lost its copy.
- `tool_run.status = 'pending'` rows in SQLite are **not** read for this. After an app restart no run is alive, so those rows can never be answered (see "Startup sweep").

## New invoke channel: `approval.listPending`

Added to `IPC_CHANNEL_NAMES` in `packages/shared/src/channels.ts` (invoke channels go from 7 to 8). No new push channel: `IPC_PUSH_CHANNEL_NAMES` stays `['run.event']`.

### Request (`packages/shared/src/ipc.ts`)

```ts
'approval.listPending': z.strictObject({ threadId }), // threadId = z.uuid(), same as thread.get
```

### Response (`packages/shared/src/thread.ts`, `IpcResponses['approval.listPending']`)

```ts
export interface PendingApproval {
  approvalId: string;   // Majarra's own id, exactly what approval_request.approvalId carried. Send back to approval.decide unchanged.
  runId: string;        // run that asked; the chat view places the card after that run's turn (same rule as #35/#39)
  toolRunId: string;    // tool_run.id of the held tool call
  toolCallId: string;   // same as approval_request.toolCallId
  tool: string;         // same as approval_request.tool
  summary: string;      // the command text shown on the card, same as approval_request.summary (max 4000)
  risk: 'low' | 'medium' | 'high';
  createdAt: string;    // ISO 8601 UTC, when main raised the approval
  expiresAt: string;    // ISO 8601 UTC, createdAt + timeout; at this time main denies it with decided_by 'timeout'
}

export interface ApprovalListPendingResponse {
  threadId: string;
  approvals: PendingApproval[]; // oldest first (createdAt asc, then approvalId); at most 50
}
```

Rules for main:

1. Returns only approvals still in `#pending` whose run belongs to `threadId`. Decided, timed-out and run-ended ones are never listed.
2. Unknown or empty thread: `{ threadId, approvals: [] }`, not an error. (`thread.get` already reports unknown threads.)
3. Read-only. Listing never extends, restarts or settles a timer.
4. Field values are byte-for-byte what the live `approval_request` event carried, so the renderer can build the same card from either source. PolicyEngine stores `threadId`, `toolCallId`, `tool`, `summary`, `risk`, `createdAt` and `expiresAt` on each pending entry to make this possible.
5. Response is validated with a zod schema in `@majarra/shared` before it is returned (same as run events).

## When the renderer calls it

- **Thread open:** every time the chat view mounts for a thread or switches to another thread.
- **Reload:** a reload is a fresh mount, so the same call covers it. No separate reload hook.
- **Not polled.** Live changes keep arriving on `run.event`.

## Reconciling with live events (no duplicate cards)

Cards are kept in one map keyed by `approvalId`. Order of operations on open:

1. Subscribe to `run.event` for the thread **first**, then call `approval.listPending`. Anything raised while the call is in flight still arrives live.
2. Merge the response into the map:
   - `approvalId` already in the map (it arrived live first): keep the existing card and its UI state (focus, sending, failures). Do not add a second one.
   - Not in the map: add it as a pending card, placed by `runId`.
3. Cards in the map with status `pending` that are **not** in the response and did **not** arrive live after the call was sent: the approval is gone in main (decided elsewhere, timed out or run ended). Mark the card closed with the existing "expired" outcome line and lock both buttons. Never delete it silently.
4. A live `approval_request` for an id already in the map is a no-op (idempotent upsert).

Track "arrived after the call was sent" with a per-mount counter: bump it before calling, stamp each live card with the counter value it arrived at.

Other cases:

- `approval.decide` on a card restored from the list works exactly like a live one: same `approvalId`, same `{ approvalId, decision }` payload.
- `approval.decide` returns `NOT_FOUND` (it timed out or was settled between list and click): show the expired outcome, lock the buttons. No retry.
- `approval.listPending` fails (IPC error): keep whatever cards are already in the map, show nothing new, log once. Do not block the chat. Deny-by-timeout in main still protects the user.
- Deny keeps focus on mount for restored cards too, and the held-Space guard from #35 applies to them unchanged.

## Startup sweep (P1-B9)

On main start, before any window loads, every `tool_run` row still `'pending'` from a previous process is set to `'denied'` with an `approval` row `decided_by = 'run_ended'`, in one transaction. Those runs are dead, and leaving them pending would make the audit log lie.

## Acceptance

**P1-B9 (Backend)**
- Unit: two threads with pending approvals, `listPending(threadA)` returns only A's, oldest first, all 9 fields set and equal to the emitted `approval_request`.
- Unit: after Approve, Deny, timeout and `endRun`, the approval is no longer listed.
- Unit: unknown thread → empty list; payload with extra keys or a bad uuid → `INVALID_PAYLOAD`.
- Unit: listing does not change `expiresAt` or the timer.
- Unit: startup sweep turns leftover `'pending'` rows into `'denied'` / `run_ended`.
- `e2e/tests/launch.spec.ts` channel list and the renderer bridge (`apps/desktop/renderer/src/bridge.ts`, `mockBridge.ts`) gain `approval.listPending`; Backend adds the main + shared + preload side and the one-line launch.spec change, Frontend owns the bridge files.

**P1-F2c part 2 (Frontend)**
- Electron E2E with FakeEngine's approval script: reload while the run waits → exactly one card is back, after the right turn, and Deny still blocks the tool.
- Electron E2E: switch to another thread and back while waiting → exactly one card, no duplicate.
- Unit: merge rules 2 to 4 above, including "gone in main → expired, buttons locked".
- Unit: `approval.listPending` failure leaves existing cards untouched.

Until P1-B9 lands, Frontend can build against this shape with the mock bridge returning a fixed `ApprovalListPendingResponse`.
