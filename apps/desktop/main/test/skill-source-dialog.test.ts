import { describe, expect, it } from 'vitest';
import { createSkillSourcePicker, type SkillSourceDialogOptions } from '../src/claude-import-dialog.js';

describe('createSkillSourcePicker (skills pop-up)', () => {
  it('opens a file dialog for .md files or a folder dialog, in the UI language, and returns the pick', async () => {
    const seen: SkillSourceDialogOptions[] = [];
    const pick = createSkillSourcePicker({
      showOpenDialog: async (options) => {
        seen.push(options);
        return { canceled: false, filePaths: ['/home/p/SKILL.md'] };
      },
      locale: () => 'ar',
      home: () => '/home/p',
    });
    await expect(pick('file')).resolves.toBe('/home/p/SKILL.md');
    await pick('folder');
    expect(seen[0]).toMatchObject({ properties: ['openFile'], defaultPath: '/home/p', filters: [{ extensions: ['md'] }] });
    expect(seen[0]?.title).toBe('اختر ملف SKILL.md');
    expect(seen[1]).toMatchObject({ properties: ['openDirectory'] });
    expect(seen[1]?.filters).toBeUndefined();
  });

  it('answers null when the dialog is closed', async () => {
    const pick = createSkillSourcePicker({ showOpenDialog: async () => ({ canceled: true, filePaths: [] }), locale: () => 'en', home: () => '/h' });
    await expect(pick('file')).resolves.toBeNull();
  });
});
