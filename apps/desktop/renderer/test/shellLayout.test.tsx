import { afterEach, describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useShellLayout } from '../src/shell/useShellLayout';
import { fakeWindow } from './helpers';

describe('layout breaks', () => {
  let win: ReturnType<typeof fakeWindow> | null = null;
  afterEach(() => win?.restore());

  it.each([
    [1440, 'wide'],
    [1100, 'wide'],
    [1099, 'compact'],
    [760, 'compact'],
    [759, 'narrow'],
    [360, 'narrow'],
  ] as const)('%i px is %s', (width, layout) => {
    win = fakeWindow(width);
    expect(renderHook(() => useShellLayout()).result.current).toBe(layout);
  });

  it('follows the window', () => {
    win = fakeWindow(1440);
    const { result } = renderHook(() => useShellLayout());
    win.resize(900);
    expect(result.current).toBe('compact');
    win.resize(390);
    expect(result.current).toBe('narrow');
  });

  it('assumes a desktop window where there is no matchMedia', () => {
    expect(renderHook(() => useShellLayout()).result.current).toBe('wide');
  });
});
