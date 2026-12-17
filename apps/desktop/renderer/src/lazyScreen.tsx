import { Suspense, use, type ComponentType, type JSX } from 'react';

// Speed pass (2026-12-17): screens and panels that are not on screen at start live in their own
// chunks, so the main window's entry and the ask bar's window parse less. The main window loads
// them all (in parallel, after the App chunk) before its first render (loadStartScreens), so a
// person who clicks or types right after start finds every screen there at once, as with a plain
// import. Only a screen marked `whenIdle` (the terminal, the largest library in the app) waits for
// an idle moment after the first paint (preloadScreensWhenIdle); opened before that, it shows a
// moment later, with no spinner flash.
//
// Unlike React.lazy, a screen whose chunk is already in shows in the same render, with no Suspense
// fallback first: the same tree as a plain import, so behaviour and tests stay as they were.

interface Loader {
  readonly load: () => Promise<void>;
  /** Left out of the start (loadStartScreens), fetched when the window is idle. */
  readonly whenIdle: boolean;
}

export interface LazyScreenOptions {
  /** Not needed in the first moments: fetched once the shell has painted and the window is idle. */
  readonly whenIdle?: boolean;
}

const loaders: Loader[] = [];

/** A component whose code is fetched on first use (or by preloadScreens), with the same props. */
export function lazyScreen<P extends object>(
  importer: () => Promise<ComponentType<P>>,
  options: LazyScreenOptions = {},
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
  loaders.push({ load, whenIdle: options.whenIdle === true });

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

/**
 * Fetch, in parallel, every screen a person can open right after start (all but `whenIdle`). The
 * main window awaits this before its first render. A failed fetch does not hold the start back:
 * that screen tries again when opened.
 */
export function loadStartScreens(): Promise<void> {
  return Promise.all(loaders.filter((l) => !l.whenIdle).map((l) => l.load().catch(() => undefined))).then(() => undefined);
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
