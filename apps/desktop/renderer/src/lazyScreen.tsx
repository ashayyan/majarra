import { Suspense, use, type ComponentType, type JSX } from 'react';

// Speed pass (2026-12-17): screens and panels that are not on screen at start live in their own
// chunks, so the window parses less before its first paint. Each one is fetched in the background
// once the shell is up (preloadScreens), so opening it later usually shows it at once; if the person
// is quicker, nothing shows for the moment the chunk takes (no spinner flash) and then the screen.
//
// Unlike React.lazy, a screen whose chunk is already in shows in the same render, with no Suspense
// fallback first: the same tree as a plain import, so behaviour and tests stay as they were.

interface Loader {
  readonly load: () => Promise<void>;
}

const loaders: Loader[] = [];

/** A component whose code is fetched on first use (or by preloadScreens), with the same props. */
export function lazyScreen<P extends object>(
  importer: () => Promise<ComponentType<P>>,
): ComponentType<P> & { preload: () => Promise<void> } {
  let loaded: ComponentType<P> | null = null;
  let pending: Promise<void> | null = null;
  const load = (): Promise<void> => {
    pending ??= importer().then(
      (component) => {
        loaded = component;
      },
      (error: unknown) => {
        // A failed fetch may succeed on the next open.
        pending = null;
        throw error;
      },
    );
    return pending;
  };
  loaders.push({ load });

  function Loaded(props: P): JSX.Element {
    if (!loaded) use(load());
    const Component = loaded as unknown as ComponentType<P>;
    return <Component {...props} />;
  }

  function Screen(props: P): JSX.Element {
    return (
      <Suspense fallback={null}>
        <Loaded {...props} />
      </Suspense>
    );
  }
  Screen.preload = load;
  return Screen;
}

/** Fetch every lazy screen's chunk now. Failures are left for the screen's own open to retry. */
export function preloadScreens(): Promise<void> {
  return Promise.all(loaders.map((l) => l.load().catch(() => undefined))).then(() => undefined);
}

/**
 * Preload once the shell has painted, one chunk per idle moment, so fetching and compiling them
 * never competes with the start or with a reply streaming in. Returns a cancel for unmount.
 */
export function preloadScreensWhenIdle(): () => void {
  const g = globalThis as {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  const later = (cb: () => void): (() => void) => {
    if (g.requestIdleCallback && g.cancelIdleCallback) {
      const id = g.requestIdleCallback(cb, { timeout: 5_000 });
      const cancel = g.cancelIdleCallback;
      return () => cancel(id);
    }
    const timer = setTimeout(cb, 200);
    return () => clearTimeout(timer);
  };
  let cancel: () => void = () => undefined;
  let stopped = false;
  const next = (i: number) => {
    if (stopped || i >= loaders.length) return;
    cancel = later(() => {
      void (loaders[i] as Loader)
        .load()
        .catch(() => undefined)
        .then(() => next(i + 1));
    });
  };
  next(0);
  return () => {
    stopped = true;
    cancel();
  };
}
