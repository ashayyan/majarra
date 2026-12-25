import '@testing-library/jest-dom/vitest';
import { afterEach, beforeAll } from 'vitest';
import { cleanup } from '@testing-library/react';
import { preloadScreens } from '../src/lazyScreen';

// Speed pass: screens split into their own chunks render at once in tests, as with a plain import.
beforeAll(() => preloadScreens());

// A window with room for the whole sidebar (shell/sidePlaces.ts); a test for a short one says so.
if (typeof window !== 'undefined') Object.assign(window, { innerHeight: 1000 });

afterEach(() => {
  // Node-environment files (the lint test) have no DOM to reset.
  if (typeof document === 'undefined') return;
  cleanup();
  localStorage.clear();
});
