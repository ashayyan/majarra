import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { App } from '../src/App';
import { readInitialTheme, THEME_KEY } from '../src/theme';

describe('readInitialTheme', () => {
  it('defaults to dark', () => {
    expect(readInitialTheme(localStorage)).toBe('dark');
  });
  it('uses a saved valid theme', () => {
    localStorage.setItem(THEME_KEY, 'light');
    expect(readInitialTheme(localStorage)).toBe('light');
  });
  it('ignores an unknown saved value', () => {
    localStorage.setItem(THEME_KEY, 'neon');
    expect(readInitialTheme(localStorage)).toBe('dark');
  });
  it('survives storage that throws', () => {
    const broken = { getItem: () => { throw new Error('denied'); } } as unknown as Storage;
    expect(readInitialTheme(broken)).toBe('dark');
  });
});

describe('useTheme with blocked storage', () => {
  it('renders the shell in dark when reading localStorage itself throws', () => {
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('denied', 'SecurityError');
      },
    });
    try {
      render(<App />);
      expect(screen.getByRole('main')).toBeInTheDocument();
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    } finally {
      if (original) Object.defineProperty(window, 'localStorage', original);
    }
  });
});
