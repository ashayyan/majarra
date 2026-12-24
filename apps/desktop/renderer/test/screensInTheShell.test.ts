import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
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

  it('has one way out of a screen, drawn in one place', () => {
    const drawn = screens.filter((f) => /t\('connBack'\)/.test(readFileSync(join(src, f), 'utf8')));
    expect(drawn).toEqual([join('states', 'BackButton.tsx')]);
    const words = readFileSync(join(src, 'i18n/en.json'), 'utf8').match(/"Back to the chat"/g);
    expect(words).toHaveLength(1);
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
