import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from '../src/i18n/en.json' with { type: 'json' };
import { appCommands } from '../src/palette/appCommands';
import { MORE_PLACES, SIDE_PLACES } from '../src/shell/sidePlaces';
import { allSheets } from './styleSheet';

const src = join(process.cwd(), 'src');
const screens = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx'));
const nothing = () => undefined;

describe('screens in the shell', () => {
  // The shell hides the chat behind an open screen. A sheet that hid "everything but me" once left whole screens empty.
  it('leaves hiding what is behind a screen to the shell', () => {
    const own = allSheets().filter(([file, css]) => file !== 'styles/shell.css' && /\.(content|shell)\b[^{}]*:not\([^{}]*\{[^{}]*display:\s*none/.test(css));
    expect(own.map(([file]) => file)).toEqual([]);
  });

  // One of each: a second way out, failure or empty place is how the screens came to look like five products.
  it('has one way out of a screen, one cross, one failure and one empty place, each drawn in one file', () => {
    const drawnBy = (what: RegExp) => screens.filter((f) => what.test(readFileSync(join(src, f), 'utf8'))).map((f) => f.replaceAll('\\', '/'));
    expect(drawnBy(/t\('connBack'\)/)).toEqual(['states/ViewHead.tsx']);
    expect(drawnBy(/className="view-(head|top|back)/)).toEqual(['states/ViewHead.tsx']);
    expect(drawnBy(/t\('memoryClose'\)/).filter((f) => f !== 'teams/TeamScreen.tsx')).toEqual(['states/CloseButton.tsx']);
    // The chat's own come with its new composer.
    expect(drawnBy(/t\('retry'\)/).filter((f) => f !== 'chat/ChatView.tsx')).toEqual(['states/Blocks.tsx']);
    expect(drawnBy(/className="empty-mark"/)).toEqual(['states/Blocks.tsx']);
    const copy = readFileSync(join(src, 'i18n/en.json'), 'utf8');
    for (const words of ['Back to the chat', 'Try again']) expect(copy.match(new RegExp(`: "${words}"`, 'g')), words).toHaveLength(1);
  });

  // The button says it, so the sentence before it does not.
  it('says "Try again" once where something could not be read', () => {
    const copy: Readonly<Record<string, string>> = en;
    const said = screens.flatMap((f) => [...readFileSync(join(src, f), 'utf8').matchAll(/<LoadError\b[^]*?<\/LoadError>/g)].flatMap(([block]) => [...block.matchAll(/'(\w+)'/g)].map(([, key = '']) => copy[key] ?? '')));
    expect(said.length).toBeGreaterThan(30);
    expect(said.filter((words) => /try again/i.test(words))).toEqual([]);
  });

  it('opens every place of the sidebar from the palette too', () => {
    const list = appCommands({
      threads: [],
      canChat: true,
      newChat: nothing,
      focusComposer: nothing,
      openThread: nothing,
      stopAll: nothing,
      openMemory: nothing,
      openLogbook: nothing,
      openConnections: nothing,
      openSettings: nothing,
      openTrophies: nothing,
      openSkills: nothing,
      openTeam: nothing,
      routines: { list: [], open: nothing, newRoutine: nothing, edit: nothing },
    }).map((c) => (c.id === 'model-team' ? 'team' : c.id));
    for (const place of [...SIDE_PLACES, ...MORE_PLACES]) if (place.id !== 'more') expect(list).toContain(place.id);
  });
});
