import '@testing-library/jest-dom/vitest';
import { afterEach, beforeAll } from 'vitest';
import { cleanup } from '@testing-library/react';
import { preloadScreens } from '../src/lazyScreen';

// Speed pass: screens split into their own chunks render at once in tests, as with a plain import.
beforeAll(() => preloadScreens());

afterEach(() => {
  // Node-environment files (the lint test) have no DOM to reset.
  if (typeof document === 'undefined') return;
  cleanup();
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.setAttribute('lang', 'ar');
  document.documentElement.setAttribute('dir', 'rtl');
});
