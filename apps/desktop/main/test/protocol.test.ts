import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { contentTypeFor, resolveAssetPath } from '../src/protocol.js';

const root = path.resolve('/srv/renderer/dist');

describe('resolveAssetPath', () => {
  it('maps the app root to index.html', () => {
    expect(resolveAssetPath(root, 'app://majarra/')).toBe(path.join(root, 'index.html'));
  });

  it('maps nested assets inside the root', () => {
    expect(resolveAssetPath(root, 'app://majarra/assets/index-abc.js')).toBe(
      path.join(root, 'assets', 'index-abc.js'),
    );
  });

  it('ignores query and hash', () => {
    expect(resolveAssetPath(root, 'app://majarra/index.html?x=1#top')).toBe(
      path.join(root, 'index.html'),
    );
  });

  it('decodes percent-encoded names', () => {
    expect(resolveAssetPath(root, 'app://majarra/assets/a%20b.woff2')).toBe(
      path.join(root, 'assets', 'a b.woff2'),
    );
  });

  it.each([
    'app://majarra/../secret.txt',
    'app://majarra/%2e%2e/secret.txt',
    'app://majarra/assets/%2e%2e%2f%2e%2e%2fsecret.txt',
    'app://majarra/assets/..%5c..%5csecret.txt',
    'app://majarra/%00index.html',
  ])('refuses to escape the root: %s', (url) => {
    expect(resolveAssetPath(root, url)).toBeNull();
  });

  it.each(['app://other/index.html', 'https://majarra/index.html', 'garbage'])(
    'refuses other origins: %s',
    (url) => {
      expect(resolveAssetPath(root, url)).toBeNull();
    },
  );
});

describe('contentTypeFor', () => {
  it.each([
    ['index.html', 'text/html; charset=utf-8'],
    ['a.js', 'text/javascript; charset=utf-8'],
    ['a.css', 'text/css; charset=utf-8'],
    ['f.woff2', 'font/woff2'],
    ['i.svg', 'image/svg+xml'],
    ['i.png', 'image/png'],
    ['x.unknown', 'application/octet-stream'],
  ])('%s -> %s', (file, type) => {
    expect(contentTypeFor(file)).toBe(type);
  });
});
