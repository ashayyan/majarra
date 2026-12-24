import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BridgeChannel, MajarraBridge, TrophyStateView } from '../src/bridge';
import { createMockBridge } from '../src/mockBridge';
import { GalaxyHome } from '../src/galaxy/GalaxyHome';
import type { BotView } from '../src/galaxy/model';
import { appCommands, type AppCommandInput } from '../src/palette/appCommands';
import { Planet } from '../src/planets/Planet';
import { readTrophyState } from '../src/trophies/api';
import { sampleTrophyState } from '../src/trophies/sample';
import { TrophiesScreen } from '../src/trophies/TrophiesScreen';
import { NoticeTray, useNoticesShown } from '../src/shell/NoticeTray';
import { TrophyUnlock } from '../src/trophies/TrophyUnlock';
import { useTrophies } from '../src/trophies/useTrophies';
import en from '../src/i18n/en.json';

// Trophies and the season pass (2026-12-17).

const BOTS: BotView[] = [
  { id: '00000000-0000-4000-8000-000000000001', name: 'Writer', color: 'sky', state: 'idle' },
  { id: '00000000-0000-4000-8000-000000000002', name: 'Researcher', color: 'oasis', state: 'idle' },
];

function harness(state: TrophyStateView = sampleTrophyState(BOTS.map((b) => b.id))) {
  const mock = createMockBridge({ trophies: state, bots: BOTS.map((b) => ({ id: b.id, name: b.name, avatar: b.color, engine: 'claude' })) as never });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  return { bridge, invoke };
}

function Screen({ bridge, onClose }: { bridge: MajarraBridge; onClose: () => void }) {
  const trophies = useTrophies(bridge);
  return <TrophiesScreen trophies={trophies} bots={BOTS} onClose={onClose} />;
}

function Unlock({ bridge, paused = false, onOpen }: { bridge: MajarraBridge; paused?: boolean; onOpen: () => void }) {
  const trophies = useTrophies(bridge);
  return <TrophyUnlock trophies={trophies} paused={paused} onOpen={onOpen} />;
}

function renderScreen() {
  const h = harness();
  const onClose = vi.fn();
  render(
    <Screen bridge={h.bridge} onClose={onClose} />,
  );
  return { ...h, onClose, user: userEvent.setup() };
}

describe('trophies api', () => {
  it('reads a whole state and refuses one that does not fit', () => {
    const state = sampleTrophyState();
    expect(readTrophyState(state)).toEqual(state);
    expect(readTrophyState({ ...state, owned: ['gift_card'] })).toBeNull();
    expect(readTrophyState({ ...state, trophies: [{ ...state.trophies[0], id: 'made_up' }] })).toBeNull();
  });
});

describe('Trophies screen', () => {
  it('leads with what is earned, and shows the moons of one planet at a time, each in words', async () => {
    const { user } = renderScreen();
    expect(await screen.findByText('5 of 13 moons and 0 of 4 planets earned')).toBeInTheDocument();
    const planets = within(screen.getByRole('group', { name: en.trophyPlanets }));
    expect(planets.getAllByRole('button')).toHaveLength(4);
    // The planet with a new moon is open first.
    expect(planets.getByRole('button', { name: /^Skills/ })).toHaveAttribute('aria-pressed', 'true');

    await user.click(planets.getByRole('button', { name: 'Goals 1 of 4 moons' }));
    const jobs = within(screen.getByRole('region', { name: en.trophySetCaravan }));
    expect(jobs.getAllByRole('listitem')).toHaveLength(5);
    expect(jobs.getByText('Earned on 15 December')).toBeInTheDocument();
    expect(jobs.getByText(en.trophyHowCaravanFirstJob)).toBeInTheDocument();
    expect(jobs.getByRole('progressbar', { name: en.trophyCaravanUnderBudget })).toHaveAttribute('aria-valuenow', '4');
    expect(jobs.getByRole('progressbar', { name: en.trophyCaravanPlatinum })).toHaveAttribute('aria-valuetext', '1 of 4');
    expect(screen.getByText(en.trophiesPrivate)).toBeInTheDocument();

    await user.click(planets.getByRole('button', { name: /^Routines/ }));
    expect(screen.queryByRole('progressbar', { name: en.trophyPleiadesCleanMonth })).toBeNull();
    expect(screen.getByText(en.trophyHowPleiadesCleanMonth)).toBeInTheDocument();
  });

  it('says it is reading, then that it could not, and tries again', async () => {
    const h = harness();
    let fail = true;
    const bridge: MajarraBridge = {
      channels: h.bridge.channels,
      invoke: ((channel: BridgeChannel, payload: never) => (fail ? Promise.reject(new Error('no')) : h.bridge.invoke(channel, payload))) as MajarraBridge['invoke'],
    };
    render(<Screen bridge={bridge} onClose={vi.fn()} />);
    expect(screen.getByText(en.trophiesLoading)).toBeInTheDocument();
    expect(await screen.findByText(en.trophiesLoadFailed)).toBeInTheDocument();
    fail = false;
    await userEvent.setup().click(screen.getByRole('button', { name: en.retry }));
    expect(await screen.findByRole('group', { name: en.trophyPlanets })).toBeInTheDocument();
  });

  it('every trophy can be reached: the four planets hold all of them, once', async () => {
    const { user } = renderScreen();
    const names: string[] = [];
    for (const name of [en.trophySetCaravan, en.trophySetPleiades, en.trophySetLoom, en.trophySetWell]) {
      await user.click(await screen.findByRole('button', { name: new RegExp(`^${name}`) }));
      const rows = within(screen.getByRole('region', { name })).getAllByRole('listitem');
      names.push(...rows.map((row) => row.textContent ?? ''));
    }
    expect(names).toHaveLength(17);
    expect(new Set(names).size).toBe(17);
  });

  it('a planet comes into the light once its trophy is earned', async () => {
    const state = sampleTrophyState();
    const lit: TrophyStateView = {
      ...state,
      trophies: state.trophies.map((x) => (x.set === 'well' ? { ...x, earnedAt: '2026-12-18T00:00:00.000Z', seen: true } : x)),
    };
    render(<Screen bridge={harness(lit).bridge} onClose={vi.fn()} />);
    expect(await screen.findByText('6 of 13 moons and 1 of 4 planets earned')).toBeInTheDocument();
    expect(document.querySelector('.trophy-planet-art[data-set="well"]')).toHaveAttribute('data-lit');
    expect(document.querySelector('.trophy-planet-art[data-set="loom"]')).not.toHaveAttribute('data-lit');
  });

  it('marks a new moon once, then counts it as seen', async () => {
    const { invoke } = renderScreen();
    await screen.findByRole('heading', { name: en.trophySetLoom });
    expect(document.querySelector('[data-moon="loom_first_skill"] [data-part="burst"]')).not.toBeNull();
    expect(document.querySelector('[data-moon="caravan_first_job"] [data-part="burst"]')).toBeNull();
    expect(screen.getAllByText(en.trophyNew)).toHaveLength(1);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('trophies.seen', { ids: ['loom_first_skill'] }), { timeout: 2500 });
  });

  it('the season: dates not a countdown, points, a track of cosmetic rewards, and challenges', async () => {
    const { user } = renderScreen();
    await user.click(await screen.findByRole('tab', { name: en.seasonTab }));
    expect(screen.getByRole('heading', { name: 'Season 1: Suhail' })).toBeInTheDocument();
    expect(screen.getByText('14 December to 7 February')).toBeInTheDocument();
    expect(screen.getByText(new RegExp(en.seasonPromise))).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: en.seasonTrack })).toHaveAttribute('aria-valuetext', '80 points this season');
    expect(screen.getByText('Next: Palm, at 120 points')).toBeInTheDocument();
    const rewards = screen.getByRole('region', { name: en.seasonRewards });
    expect(within(rewards).getAllByRole('listitem')).toHaveLength(10);
    expect(screen.getAllByText(en.seasonStepOwned)).toHaveLength(3);
    expect(screen.getByText('Challenges: 6 of 21 done')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/days? left|streak|buy now/i);
  });

  it('wears a theme on Home and a badge on one bot', async () => {
    const { user, invoke } = renderScreen();
    await user.click(await screen.findByRole('tab', { name: en.seasonTab }));
    const dawn = screen.getByRole('button', { name: en.rewardThemeInUse });
    expect(dawn).toHaveAttribute('aria-pressed', 'true');
    await user.click(dawn);
    expect(invoke).toHaveBeenCalledWith('trophies.equip', { kind: 'theme', item: null });
    expect(await screen.findByRole('button', { name: en.rewardUseTheme })).toHaveAttribute('aria-pressed', 'false');
    const comet = screen.getByRole('group', { name: 'Wear Comet on' });
    await user.click(within(comet).getByRole('button', { name: 'Researcher' }));
    expect(invoke).toHaveBeenCalledWith('trophies.equip', { kind: 'badge', botId: BOTS[1]?.id, item: 'badge_comet' });
    await waitFor(() => expect(within(comet).getByRole('button', { name: 'Researcher' })).toHaveAttribute('aria-pressed', 'true'));
  });

  it('shows its headings, and Escape goes back', async () => {
    const { user, onClose } = renderScreen();
    expect(await screen.findByRole('heading', { name: en.trophiesTitle })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: en.trophySetLoom })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });
});

describe('a new moon’s notice', () => {
  it('shows once and marks the moon seen; held while the screen is open', async () => {
    const h = harness();
    const onOpen = vi.fn();
    const view = render(
      <Unlock bridge={h.bridge} onOpen={onOpen} />,
    );
    expect(await screen.findByText('You earned a moon: First skill kept')).toBeInTheDocument();
    expect(document.querySelector('.trophy-unlock .trophy-moon [data-part="burst"]')).not.toBeNull();
    await waitFor(() => expect(h.invoke).toHaveBeenCalledWith('trophies.seen', { ids: ['loom_first_skill'] }));
    await userEvent.setup().click(screen.getByRole('button', { name: en.trophySee }));
    expect(onOpen).toHaveBeenCalled();
    expect(screen.queryByText('You earned a moon: First skill kept')).toBeNull();
    view.unmount();

    // Behind a more pressing notice it is not on screen, so it does not count as seen.
    const behind = harness();
    const Update = () => {
      useNoticesShown('update', 1);
      return null;
    };
    const tray = render(
      <NoticeTray>
        <Update />
        <Unlock bridge={behind.bridge} onOpen={onOpen} />
      </NoticeTray>,
    );
    const rest = await screen.findByRole('button', { name: en.noticesMoreLabel.replace('{count}', '1') });
    expect(screen.queryByText(/You earned a moon/)).toBeNull();
    expect(behind.invoke).not.toHaveBeenCalledWith('trophies.seen', expect.anything());
    await userEvent.setup().click(rest);
    expect(screen.getByText('You earned a moon: First skill kept')).toBeInTheDocument();
    await waitFor(() => expect(behind.invoke).toHaveBeenCalledWith('trophies.seen', { ids: ['loom_first_skill'] }));
    tray.unmount();

    const paused = harness();
    render(
      <Unlock bridge={paused.bridge} paused onOpen={onOpen} />,
    );
    await waitFor(() => expect(paused.invoke).toHaveBeenCalledWith('trophies.get', {}));
    expect(screen.queryByText(/You earned a moon/)).toBeNull();
    expect(paused.invoke).not.toHaveBeenCalledWith('trophies.seen', expect.anything());
  });
});

describe('rewards on Home', () => {
  it('puts the theme on the sky and the badge beside its bot', () => {
    render(
      <GalaxyHome
          bots={BOTS}
          rooms={[]}
          threads={[]}
          handoffs={[]}
          onOpenBot={vi.fn()}
          onOpenThread={vi.fn()}
          onChatBot={vi.fn()}
          onEditBot={vi.fn()}
          onChatRoom={vi.fn()}
          look={{ theme: 'theme_rose', skins: { [BOTS[0]?.id ?? '']: 'skin_moons' }, badges: { [BOTS[1]?.id ?? '']: 'badge_palm' } }}
        />,
    );
    expect(document.querySelector('.galaxy')).toHaveAttribute('data-look', 'theme_rose');
    expect(document.querySelector(`[data-bot="${BOTS[0]?.id}"] .planet[data-skin="skin_moons"]`)).not.toBeNull();
    expect(document.querySelector(`[data-bot="${BOTS[1]?.id}"] [data-badge="badge_palm"]`)).not.toBeNull();
    // What the mark is, in words: in the tooltip and in the planet's name.
    const wearer = document.querySelector(`[data-bot="${BOTS[1]?.id}"]`);
    const worn = en.galaxyBadge.replace('{badge}', en.rewardBadgePalm);
    expect(wearer).toHaveAttribute('title', `${BOTS[1]?.name}, ${worn}`);
    expect(wearer?.getAttribute('aria-label')).toContain(worn);
    expect(document.querySelector(`[data-bot="${BOTS[0]?.id}"]`)).toHaveAttribute('title', BOTS[0]?.name);
  });

  it('marks a planet that wears a skin, and only that one', () => {
    const worn = render(<Planet color="gold" skin="skin_sadu" />).container.querySelector('.planet');
    const plain = render(<Planet color="gold" />).container.querySelector('.planet');
    expect(worn).toHaveAttribute('data-skin', 'skin_sadu');
    expect(plain).not.toHaveAttribute('data-skin');
  });
});

describe('a reward that cannot be worn', () => {
  it('says why: no bots yet, or a refusal from main', async () => {
    const h = harness();
    const user = userEvent.setup();
    const refuse: MajarraBridge = {
      channels: h.bridge.channels,
      invoke: ((channel: BridgeChannel, payload: never) =>
        channel === 'trophies.equip' ? Promise.reject(new Error('no')) : h.bridge.invoke(channel, payload)) as MajarraBridge['invoke'],
    };
    function NoBots() {
      return <TrophiesScreen trophies={useTrophies(refuse)} bots={[]} onClose={vi.fn()} />;
    }
    render(<NoBots />);
    await user.click(await screen.findByRole('tab', { name: en.seasonTab }));
    expect(screen.getAllByText(en.rewardNoBots)).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: en.rewardThemeInUse }));
    expect(await screen.findByText(en.rewardWearFailed)).toBeInTheDocument();
  });
});

describe('palette', () => {
  it('opens Trophies, findable by season or rewards', () => {
    const base: AppCommandInput = {
      threads: [],
      canChat: true,
      newChat: () => undefined,
      focusComposer: () => undefined,
      openThread: () => undefined,
      stopAll: () => undefined,
    };
    expect(appCommands(base).some((c) => c.id === 'trophies')).toBe(false);
    const run = vi.fn();
    const cmd = appCommands({ ...base, openTrophies: run }).find((c) => c.id === 'trophies');
    expect(cmd?.label).toBe(en.cmdTrophies);
    expect(cmd?.alt.join(' ')).toContain('season');
    cmd?.run();
    expect(run).toHaveBeenCalled();
  });
});

describe('trophy motion styles', () => {
  const css = readFileSync(join(process.cwd(), 'src/styles/trophies.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  it('animates opacity and transform only, and only with motion allowed by the OS and the app', () => {
    for (const frame of css.matchAll(/@keyframes\s+[\w-]+\s*{([\s\S]*?)\n}/g)) {
      for (const prop of (frame[1] ?? '').matchAll(/([\w-]+)\s*:/g)) expect(['opacity', 'transform']).toContain(prop[1]);
    }
    const at = css.indexOf('@media (prefers-reduced-motion: no-preference)');
    expect(at).toBeGreaterThan(0);
    expect(css.slice(0, at)).not.toMatch(/\b(animation|transition):/);
    const inside = css.slice(at, css.indexOf('@keyframes'));
    for (const rule of inside.matchAll(/([^{}]+)\{[^{}]*\banimation:/g)) {
      for (const selector of (rule[1] ?? '').split(/,(?![^()]*\))/)) expect(selector.trim()).toMatch(/^:root:not\(\[data-motion='still'\]\)/);
    }
  });

  it('loads before the shared motion rules', () => {
    const main = readFileSync(join(process.cwd(), 'src/main.tsx'), 'utf8');
    expect(main.indexOf('trophies.css')).toBeGreaterThan(0);
    expect(main.indexOf('trophies.css')).toBeLessThan(main.indexOf('motion.css'));
  });
});
