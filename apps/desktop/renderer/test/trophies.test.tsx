import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BridgeChannel, MajarraBridge, TrophyStateView } from '../src/bridge';
import { I18nProvider, type Locale } from '../src/i18n';
import { createMockBridge } from '../src/mockBridge';
import { GalaxyHome } from '../src/galaxy/GalaxyHome';
import type { BotView } from '../src/galaxy/model';
import { appCommands, type AppCommandInput } from '../src/palette/appCommands';
import { Planet } from '../src/sprites';
import { readTrophyState } from '../src/trophies/api';
import { sampleTrophyState } from '../src/trophies/sample';
import { TrophiesScreen } from '../src/trophies/TrophiesScreen';
import { TrophyUnlock } from '../src/trophies/TrophyUnlock';
import { useTrophies } from '../src/trophies/useTrophies';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

// Trophies and the season pass (2026-12-17).

const BOTS: BotView[] = [
  { id: '00000000-0000-4000-8000-000000000001', name: 'Writer', color: 'sky', state: 'idle' },
  { id: '00000000-0000-4000-8000-000000000002', name: 'الباحث', color: 'oasis', state: 'idle' },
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

function renderScreen(locale: Locale = 'en') {
  const h = harness();
  const onClose = vi.fn();
  render(
    <I18nProvider locale={locale}>
      <Screen bridge={h.bridge} onClose={onClose} />
    </I18nProvider>,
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
  it('shows four constellations, each trophy in words, with counts only where they count', async () => {
    renderScreen();
    expect(await screen.findByRole('heading', { name: en.trophySetCaravan })).toBeInTheDocument();
    for (const name of [en.trophySetPleiades, en.trophySetLoom, en.trophySetWell]) expect(screen.getByRole('heading', { name })).toBeInTheDocument();
    expect(screen.getByText('Stars lit: 5 of 17')).toBeInTheDocument();
    expect(screen.getAllByText(/^Lit on 1[4-7] December$/)).toHaveLength(5);
    expect(screen.getByRole('progressbar', { name: en.trophyCaravanUnderBudget })).toHaveAttribute('aria-valuenow', '4');
    expect(screen.queryByRole('progressbar', { name: en.trophyPleiadesCleanMonth })).toBeNull();
    expect(screen.getByText(en.trophiesPrivate)).toBeInTheDocument();
  });

  it('bursts a new star once, then marks it seen', async () => {
    const { invoke } = renderScreen();
    await screen.findByRole('heading', { name: en.trophySetLoom });
    expect(document.querySelector('[data-star="loom_first_skill"] [data-part="burst"]')).not.toBeNull();
    expect(document.querySelector('[data-star="caravan_first_job"] [data-part="burst"]')).toBeNull();
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('trophies.seen', { ids: ['loom_first_skill'] }), { timeout: 2500 });
  });

  it('the season: dates not a countdown, points, a track of cosmetic rewards, and challenges', async () => {
    const { user } = renderScreen();
    await user.click(await screen.findByRole('tab', { name: en.seasonTab }));
    expect(screen.getByRole('heading', { name: 'Season 1: Suhail' })).toBeInTheDocument();
    expect(screen.getByText('14 December to 7 February')).toBeInTheDocument();
    expect(screen.getByText(en.seasonPromise)).toBeInTheDocument();
    const track = screen.getByRole('region', { name: en.seasonTrack });
    expect(within(track).getAllByRole('listitem')).toHaveLength(10);
    expect(screen.getAllByText(en.seasonStepOwned)).toHaveLength(3);
    expect(screen.getByText('Challenges: 7 of 22 done')).toBeInTheDocument();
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
    await user.click(within(comet).getByRole('button', { name: 'الباحث' }));
    expect(invoke).toHaveBeenCalledWith('trophies.equip', { kind: 'badge', botId: BOTS[1]?.id, item: 'badge_comet' });
    await waitFor(() => expect(within(comet).getByRole('button', { name: 'الباحث' })).toHaveAttribute('aria-pressed', 'true'));
  });

  it('speaks Arabic, and Escape goes back', async () => {
    const { user, onClose } = renderScreen('ar');
    expect(await screen.findByRole('heading', { name: ar.trophiesTitle })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: ar.trophySetPleiades })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });
});

describe('a new star’s notice', () => {
  it('shows once with its burst and marks the star seen; held while the screen is open', async () => {
    const h = harness();
    const onOpen = vi.fn();
    const view = render(
      <I18nProvider locale="en">
        <Unlock bridge={h.bridge} onOpen={onOpen} />
      </I18nProvider>,
    );
    expect(await screen.findByText('A new star: First skill kept')).toBeInTheDocument();
    expect(document.querySelector('.trophy-unlock .trophy-star[data-burst]')).not.toBeNull();
    await waitFor(() => expect(h.invoke).toHaveBeenCalledWith('trophies.seen', { ids: ['loom_first_skill'] }));
    await userEvent.setup().click(screen.getByRole('button', { name: en.trophySee }));
    expect(onOpen).toHaveBeenCalled();
    expect(screen.queryByText('A new star: First skill kept')).toBeNull();
    view.unmount();

    const paused = harness();
    render(
      <I18nProvider locale="en">
        <Unlock bridge={paused.bridge} paused onOpen={onOpen} />
      </I18nProvider>,
    );
    await waitFor(() => expect(paused.invoke).toHaveBeenCalledWith('trophies.get', {}));
    expect(screen.queryByText(/A new star/)).toBeNull();
    expect(paused.invoke).not.toHaveBeenCalledWith('trophies.seen', expect.anything());
  });
});

describe('rewards on Home', () => {
  it('puts the theme on the galaxy and the badge beside its bot', () => {
    render(
      <I18nProvider locale="en">
        <GalaxyHome
          bots={BOTS}
          rooms={[]}
          threads={[]}
          handoffs={[]}
          onOpenThread={vi.fn()}
          onChatBot={vi.fn()}
          onEditBot={vi.fn()}
          onChatRoom={vi.fn()}
          look={{ theme: 'theme_rose', skins: { [BOTS[0]?.id ?? '']: 'skin_moons' }, badges: { [BOTS[1]?.id ?? '']: 'badge_palm' } }}
        />
      </I18nProvider>,
    );
    expect(document.querySelector('.galaxy')).toHaveAttribute('data-look', 'theme_rose');
    expect(document.querySelector(`[data-bot="${BOTS[0]?.id}"] [data-part="moons"]`)).not.toBeNull();
    expect(document.querySelector(`[data-bot="${BOTS[1]?.id}"] [data-badge="badge_palm"]`)).not.toBeNull();
  });

  it('draws a skin over the planet’s body so it breathes and spins with it', () => {
    const { container } = render(<Planet color="gold" skin="skin_sadu" />);
    const plain = render(<Planet color="gold" />).container.querySelectorAll('[data-part="body"] rect').length;
    expect(container.querySelectorAll('[data-part="body"] rect').length).toBeGreaterThan(plain);
    expect(container.querySelector('.sprite-planet--skinned')).not.toBeNull();
  });
});

describe('palette', () => {
  it('opens Trophies, findable by season or rewards in either language', () => {
    const base: AppCommandInput = {
      locale: 'en',
      theme: 'dark',
      threads: [],
      canChat: true,
      newChat: () => undefined,
      focusComposer: () => undefined,
      openThread: () => undefined,
      toggleTheme: () => undefined,
      setLocale: () => undefined,
      stopAll: () => undefined,
    };
    expect(appCommands(base).some((c) => c.id === 'trophies')).toBe(false);
    const run = vi.fn();
    const cmd = appCommands({ ...base, openTrophies: run }).find((c) => c.id === 'trophies');
    expect(cmd?.label).toBe(en.cmdTrophies);
    expect(cmd?.alt.join(' ')).toContain('موسم');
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
