import { StrictMode, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './fonts';
import './styles/tokens.css';
import './styles/app.css';
import './styles/messages.css';
import './styles/approval.css';
import './styles/engines.css';
import './styles/chat.css';
import './styles/sprites.css';
import './styles/shell.css';
import './styles/palette.css';
import './styles/skills.css';
import './styles/states.css';
import './styles/runpanel.css';
import './styles/memory.css';
import './styles/usage.css';
import './styles/bots.css';
import './styles/rooms.css';
import './styles/onboarding.css';
import './styles/galaxy.css';
import './styles/routines.css';
import './styles/logbook.css';
import './styles/jobs.css';
import './styles/code.css';
import './styles/connections.css';
import './styles/gallery.css';
import './styles/askbar.css';
import './styles/accounts.css';
import './styles/godmode.css';
import './styles/team.css';
import './styles/trophies.css';
import './styles/motion.css';
import { isAskBarWindow } from './askbar/api';
import { loadStartScreens } from './lazyScreen';
import './screens';
import { LocaleRoot } from './i18n';
import { getBridge, initialLocale, type MajarraBridge } from './bridge';
import { loadStartFonts } from './startFonts';
import { MotionRoot } from './motion/MotionRoot';
import { applyMotionSetting } from './motion/motionSetting';
import type { GalaxyView } from './galaxy/model';

// Inside Electron the preload provides window.majarra. On the plain Vite dev server only,
// fall back to the typed mock so the thread list has something to show. The import is
// dynamic and behind import.meta.env.DEV, so production builds never contain the mock.
// UX-1: the same goes for the sample galaxy (bots and rooms have no backend until Phase 2).
async function resolveBridge(): Promise<{ bridge: MajarraBridge | null; galaxy?: GalaxyView }> {
  const real = getBridge();
  if (real) return { bridge: real };
  if (import.meta.env.DEV) {
    const [mock, { sampleUsage }, { sampleAudit }] = await Promise.all([
      import('./mockBridge'),
      import('./usage/sampleUsage'),
      import('./logbook/sampleLog'),
    ]);
    const search = new URLSearchParams(window.location.search);
    // UX-3/UX-6 dev states: ?demo=thread plays a reply with tool calls and costed usage, ?demo=fail
    // one that fails midway, ?demo=approval the FakeEngine approval script (UX-4 run panel); ?step= sets the pace in ms; ?slow= holds thread answers (loading
    // skeletons) and ?slow=list holds the list instead; ?fail=thread.get or ?fail=thread.list shows that error state.
    const demo = ({ thread: 'demo', fail: 'demoFail', approval: 'approval' } as const)[search.get('demo') ?? ''];
    const step = Number(search.get('step'));
    const slow = search.get('slow');
    const fail = search.get('fail');
    // P1-F3: two of the sample threads belong to starter bots, so the usage table shows bot names.
    const threads = mock.SAMPLE_THREADS.map((t, i) => {
      const bot = mock.SAMPLE_BOTS[i === 0 ? 1 : i === 1 ? 2 : -1];
      return bot ? { ...t, botId: bot.id } : t;
    });
    // P2-F2: a chat in the starter room, two members answered in turn.
    threads.push(mock.SAMPLE_ROOM_THREAD);
    const welcome = search.get('welcome');
    const onboardingStep = (['meet', 'engine', 'team', 'message'] as const).find((s) => s === welcome);
    const emptyUsage = search.get('galaxy') === 'empty' || search.get('usage') === 'empty';
    return {
      bridge: mock.createMockBridge({
        threads,
        // ?usage=empty: no runs counted yet (the usage screen's empty state).
        // P12-O4: the sample's runs are spread over the sample bots, so the per-bot table has rows.
        ...(emptyUsage ? {} : { usage: sampleUsage(threads.map((t) => t.id), new Date(), mock.SAMPLE_BOTS.map((b) => b.id)) }),
        // P4-F1: a sample logbook; ?log=empty starts with none (the logbook's empty state).
        ...(search.get('log') === 'empty' || search.get('galaxy') === 'empty' ? {} : { audit: sampleAudit() }),
        locale: search.get('lang') === 'en' ? 'en' : 'ar',
        messages: { [mock.SAMPLE_ROOM_THREAD.id]: mock.SAMPLE_ROOM_MESSAGES },
        ...(demo ? { reply: demo } : {}),
        ...(step > 0 ? { stepMs: step } : {}),
        ...(slow ? { delayMs: { [slow === 'list' ? 'thread.list' : 'thread.get']: 60_000 } } : {}),
        ...(fail === 'thread.get' || fail === 'thread.list' ? { fail: { [fail]: 'INTERNAL' } } : {}),
        // Dev fixture: the sample trophies arrive already seen, so no toast covers the rail.
        sampleRewardsSeen: true,
        // P2-F2: ?bots=none starts with no bots, ?bots=full with MAX_BOTS (the editor's limit).
        ...(search.get('bots') === 'none' ? { bots: [] } : {}),
        ...(search.get('bots') === 'full' ? { bots: mock.FULL_SKY_BOTS } : {}),
        // P5-F2: ?welcome=meet|engine|team|message opens the first-run welcome at that step.
        ...(onboardingStep ? { onboarding: { done: false, step: onboardingStep } } : {}),
        // P12-G1: ?offers=on shows two sample offers beside the notices.
        ...(search.get('offers') === 'on' ? { offers: mock.sampleOffers() } : {}),
        // P12-G4: ?brief=on shows today's sample brief in the corner, with the brief turned on.
        ...(search.get('brief') === 'on' ? { brief: { settings: { enabled: true, time: '08:00' }, today: mock.sampleBrief() } } : {}),
        // P5-F4: sample routines in the rail; ?routines=none starts with none.
        ...(search.get('routines') === 'none' ? {} : { routines: mock.SAMPLE_ROUTINES }),
        // ?engine=missing shows the connect card (Claude Code not installed).
        ...(search.get('engine') === 'missing' ? { detect: { state: 'not_installed' as const } } : {}),
        ...(search.get('engine') === 'signedout' ? { detect: { state: 'signed_out' as const } } : {}),
        // ?galaxy=empty: the header reads usage.today too, so it answers zeros there.
        ...(search.get('galaxy') === 'empty'
          ? { usageToday: { tokens: 0, costUsd: 0, backgroundCostUsd: 0, capUsd: null } }
          : {}),
      }),
      // ?galaxy=empty shows the no-bots state on the dev page.
      ...(search.get('galaxy') === 'empty' ? {} : { galaxy: mock.SAMPLE_GALAXY }),
    };
  }
  return { bridge: null };
}

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
const mount = root;

/** What this window shows, given the bridge and (dev page only) the sample galaxy. */
type View = (bridge: MajarraBridge | null, galaxy: GalaxyView | undefined) => ReactNode;

// Speed pass: each window fetches only its own UI, at the same time as the bridge and language.
// P12-B1: main loads the same page as #ask-bar in the hotkey's small window, which never needs the app.
const view: Promise<View> = isAskBarWindow(window.location.hash)
  ? import('./askbar/AskBar').then(({ AskBar }) => (bridge) => <AskBar bridge={bridge} />)
  : // Every screen a person can open right after start is fetched with the App chunk, in parallel,
    // and is in before the first render, so a quick click or keystroke never lands on a screen
    // that is not there yet (screens.ts, lazyScreen.tsx).
    Promise.all([import('./App'), loadStartScreens()]).then(
      ([{ App }]) =>
        (bridge, galaxy) => <App bridge={bridge} {...(galaxy ? { galaxy } : {})} />,
    );

/** Speed pass: marks the first paint of the window's UI (`majarra-shell-painted`) for the perf budget (P7-Q1). */
function PaintMark() {
  useEffect(() => {
    requestAnimationFrame(() =>
      setTimeout(() => {
        if (performance.getEntriesByName('majarra-shell-painted').length === 0) performance.mark('majarra-shell-painted');
      }, 0),
    );
  }, []);
  return null;
}

void Promise.all([
  // D21: ask main for the UI language before the first paint, so it never flips after load.
  resolveBridge().then(async (resolved) => ({ ...resolved, locale: await initialLocale(resolved.bridge) })),
  view,
  // The brand fonts too, so no text is laid out in a fallback font first (startFonts.ts).
  loadStartFonts(typeof document.fonts === 'undefined' ? undefined : document.fonts),
]).then(([{ bridge, galaxy, locale }, show, fonts]) => {
  // Read by the visual baseline (e2e/tests/visual.spec.ts): 'late' means the guard ran out.
  document.documentElement.dataset['fonts'] = fonts;
  applyMotionSetting();
  createRoot(mount).render(
    <StrictMode>
      <LocaleRoot initialLocale={locale} bridge={bridge}>
        <MotionRoot>
          {show(bridge, galaxy)}
          <PaintMark />
        </MotionRoot>
      </LocaleRoot>
    </StrictMode>,
  );
});
