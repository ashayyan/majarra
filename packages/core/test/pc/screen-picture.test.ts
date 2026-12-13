/**
 * P4-B4: the screenshot fallback's pure parts. The accessibility tree comes first and is cut
 * into parts with an expand handle; a picture is only for a window whose tree is thin; a window
 * that shows a password field or a bank page stops for the person.
 */
import { describe, expect, it } from 'vitest';
import * as core from '../../src/index.js';
import { LOOK_PART_MAX, sensitiveScreen, splitLook, treeIsThin } from '../../src/pc/screen-picture.js';

const NOTEPAD_TREE = [
  'Window "Untitled - Notepad", 900x700. Points are pixels from the window\'s top left corner.',
  '- title bar "Untitled - Notepad" [0,0 900x30]',
  '  - button "Minimize" [700,0 46x30]',
  '  - button "Maximize" [746,0 46x30]',
  '  - button "Close" [792,0 46x30]',
  '- menu bar "Application" [0,30 900x20]',
  '  - menu item "File" [0,30 40x20]',
  '  - menu item "Edit" [40,30 40x20]',
  '  - menu item "Format" [80,30 50x20]',
  '  - menu item "View" [130,30 40x20]',
  '  - menu item "Help" [170,30 40x20]',
  '- document "Text Editor" [0,50 900x600] value "hello"',
  '- status bar "Status Bar" [0,650 900x20]',
  '  - text "Ln 1, Col 6" [0,650 100x20]',
  '  - text "100%" [100,650 50x20]',
  '  - text "UTF-8" [150,650 50x20]',
].join('\n');

const OPAQUE_TREE = [
  'Window "Some Game", 1280x720. Points are pixels from the window\'s top left corner.',
  '- title bar "Some Game" [0,0 1280x30]',
  '  - menu bar "System" [0,0 30x30]',
  '    - menu item "System" [0,0 30x30]',
  '  - button "Minimize" [1100,0 46x30]',
  '  - button "Maximize" [1146,0 46x30]',
  '  - button "Close" [1192,0 46x30]',
  '- pane "Chrome Legacy Window" [0,30 1280x690]',
  '- pane [0,30 1280x690]',
].join('\n');

const OPAQUE_TREE_AR = [
  'Window "لعبة", 1280x720. Points are pixels from the window\'s top left corner.',
  '- شريط العنوان "لعبة" [0,0 1280x30]',
  '  - زر "تصغير" [1100,0 46x30]',
  '  - زر "تكبير" [1146,0 46x30]',
  '  - زر "إغلاق" [1192,0 46x30]',
  '- جزء [0,30 1280x690]',
].join('\n');

describe('treeIsThin', () => {
  it('says a window with real controls is not thin', () => {
    expect(treeIsThin(NOTEPAD_TREE)).toBe(false);
  });

  it('says a window that shows only its frame is thin, in English and Arabic Windows', () => {
    expect(treeIsThin(OPAQUE_TREE)).toBe(true);
    expect(treeIsThin(OPAQUE_TREE_AR)).toBe(true);
    expect(treeIsThin('Window "x", 10x10. Points are pixels.\n')).toBe(true);
    expect(treeIsThin('')).toBe(true);
  });

  it('does not count controls with no name, or the same frame buttons many times', () => {
    const lines = ['Window "x", 1x1.', ...Array.from({ length: 40 }, () => '- pane [0,0 1x1]'), ...Array.from({ length: 20 }, () => '  - button "Close" [0,0 1x1]')];
    expect(treeIsThin(lines.join('\n'))).toBe(true);
  });
});

describe('splitLook', () => {
  it('keeps a short tree whole', () => {
    expect(splitLook(NOTEPAD_TREE)).toEqual([NOTEPAD_TREE]);
  });

  it('cuts a long tree at line ends, each part within the limit, nothing lost', () => {
    const lines = Array.from({ length: 400 }, (_, i) => `- button "Item ${String(i)}" [0,${String(i)} 10x10]`);
    const text = lines.join('\n');
    const parts = splitLook(text, 1_000);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(1_000);
    for (const p of parts) expect(p.endsWith('\n') || p === parts.at(-1)).toBe(true);
    expect(parts.join('')).toBe(text);
  });

  it('cuts a single line longer than the limit', () => {
    const text = `${'x'.repeat(2_500)}\nshort`;
    const parts = splitLook(text, 1_000);
    expect(parts.join('')).toBe(text);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(1_000);
  });

  it('has a default part size that keeps one look small', () => {
    expect(LOOK_PART_MAX).toBeLessThanOrEqual(6_000);
    expect(splitLook('a\n'.repeat(LOOK_PART_MAX)).length).toBeGreaterThan(1);
  });
});

describe('sensitiveScreen', () => {
  it('finds a password field or a sign-in, in English and Arabic', () => {
    for (const t of ['Password', 'Enter your password', 'Sign in to continue', 'Log in', 'PIN code', 'كلمة المرور', 'أدخل كلمة السر', 'تسجيل الدخول', 'رمز التحقق']) {
      expect(sensitiveScreen(t), t).toBe('password');
    }
  });

  it('finds a bank or card page, in English and Arabic', () => {
    for (const t of ['Online Banking', 'Available balance 1,200', 'IBAN SA03 8000', 'Card number', 'CVV', 'رقم الحساب', 'الرصيد المتاح', 'مصرف الراجحي', 'رقم البطاقة', 'آيبان']) {
      expect(sensitiveScreen(t), t).toBe('banking');
    }
  });

  it('leaves an ordinary screen alone', () => {
    for (const t of ['Untitled - Notepad', 'Level 3 - Score 1200', 'Play pinned songs', 'Spotify Premium', 'ملف تحرير عرض', 'passport photo booth']) {
      expect(sensitiveScreen(t), t).toBeNull();
    }
  });

  it('is exported from the package', () => {
    expect(core.sensitiveScreen).toBe(sensitiveScreen);
    expect(core.treeIsThin).toBe(treeIsThin);
  });
});
