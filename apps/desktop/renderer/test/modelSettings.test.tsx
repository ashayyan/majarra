import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import en from '../src/i18n/en.json';
import { PictureMakerSection } from '../src/settings/PictureMakerSection';
import { ResearchKeySection } from '../src/settings/ResearchKeySection';

type Answers = Partial<Record<BridgeChannel, (payload: Record<string, unknown>) => unknown>>;
function bridgeWith(answers: Answers): { bridge: MajarraBridge; asked: [string, unknown][] } {
  const asked: [string, unknown][] = [];
  const invoke = async (channel: BridgeChannel, payload: Record<string, unknown>) => {
    asked.push([channel, payload]);
    const say = answers[channel];
    const data = await say?.(payload);
    return data === undefined ? { ok: false, error: { code: 'INTERNAL', message: '' } } : { ok: true, data };
  };
  return { bridge: { channels: Object.keys(answers), invoke } as unknown as MajarraBridge, asked };
}

describe('Settings: Web research', () => {
  afterEach(() => void vi.unstubAllGlobals());

  const open = async (answers: Answers) => {
    const { bridge, asked } = bridgeWith(answers);
    render(<ResearchKeySection bridge={bridge} />);
    return { section: within(await screen.findByRole('region', { name: en.modelResearchTitle })), asked };
  };

  it('says how to get a key, and one press saves the one that was copied', async () => {
    const { section, asked } = await open({ 'research.status': () => ({ key: false }), 'research.pasteKey': () => ({ ok: true }) });
    expect(await section.findAllByRole('listitem')).toHaveLength(3);
    expect(section.getByRole('link', { name: en.modelResearchKeyPage })).toHaveAttribute('href', expect.stringMatching(/^https:\/\/brave\.com\//));
    expect(section.queryByRole('textbox')).not.toBeInTheDocument();
    await userEvent.click(section.getByRole('button', { name: en.modelResearchPaste }));
    expect(await section.findByRole('status')).toHaveTextContent(en.modelResearchKeyKept);
    expect(section.getByText(en.modelResearchKeySaved)).toBeInTheDocument();
    expect(section.queryByRole('list')).not.toBeInTheDocument();
    // The page never holds the key: it only asks main to read it.
    expect(asked).toContainEqual(['research.pasteKey', {}]);
  });

  it.each([
    ['empty', en.modelResearchKeyEmpty],
    ['shape', en.modelResearchKeyShape],
    ['refused', en.modelResearchKeyRefused],
    ['offline', en.modelResearchKeyOffline],
    ['something new', en.modelSaveFailed],
  ])('says what is wrong with a key: %s', async (problem, words) => {
    const { section } = await open({ 'research.status': () => ({ key: false }), 'research.pasteKey': () => ({ ok: false, problem }) });
    await userEvent.click(await section.findByRole('button', { name: en.modelResearchPaste }));
    expect(await section.findByRole('alert')).toHaveTextContent(words);
    expect(section.getByRole('button', { name: en.modelResearchPaste })).toHaveFocus();
  });

  it('removes a key only after a yes, and the focus stays in the section', async () => {
    const { section, asked } = await open({ 'research.status': () => ({ key: true }), 'research.removeKey': () => ({ key: false }) });
    await userEvent.click(await section.findByRole('button', { name: en.modelResearchRemove }));
    expect(section.getByRole('button', { name: en.modelResearchKeep })).toHaveFocus();
    await userEvent.click(section.getByRole('button', { name: en.modelResearchKeep }));
    await waitFor(() => expect(section.getByRole('button', { name: en.modelResearchReplace })).toHaveFocus());
    expect(asked.map(([c]) => c)).not.toContain('research.removeKey');
    await userEvent.click(section.getByRole('button', { name: en.modelResearchRemove }));
    await userEvent.click(within(section.getByRole('group')).getByRole('button', { name: en.modelResearchRemove }));
    expect(await section.findByRole('status')).toHaveTextContent(en.modelResearchKeyGone);
    await waitFor(() => expect(section.getByRole('button', { name: en.modelResearchPaste })).toHaveFocus());
  });

  it('keeps the focus after a removal, however slow the drawing is', async () => {
    // A frame that comes before React has drawn what the answer changed.
    vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => (draw(0), 0));
    const { section } = await open({ 'research.status': () => ({ key: true }), 'research.removeKey': () => new Promise((gone) => setTimeout(() => gone({ key: false }), 20)) });
    await userEvent.click(await section.findByRole('button', { name: en.modelResearchRemove }));
    await userEvent.click(within(section.getByRole('group')).getByRole('button', { name: en.modelResearchRemove }));
    expect(await section.findByRole('status')).toHaveTextContent(en.modelResearchKeyGone);
    await waitFor(() => expect(section.getByRole('button', { name: en.modelResearchPaste })).toHaveFocus());
  });

  it('that could not be read can be read again', async () => {
    let up = false;
    const { section } = await open({ 'research.status': () => (up ? { key: true } : undefined) });
    expect(await section.findByRole('alert')).toHaveTextContent(en.modelResearchLoadFailed);
    up = true;
    await userEvent.click(section.getByRole('button', { name: en.retry }));
    expect(await section.findByText(en.modelResearchKeySaved)).toBeInTheDocument();
  });
});

describe('Settings: Making pictures', () => {
  const OPENAI = { id: 'openai', connected: true, models: ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'] };
  const XAI = { id: 'xai', connected: false, models: ['grok-imagine-image-2.0'] };
  const open = async (status: { providers: unknown[]; chosen: unknown }, answers: Answers = {}) => {
    const { bridge, asked } = bridgeWith({ 'pictures.status': () => status, 'pictures.set': (p) => ({ ...status, chosen: p.off ? null : p }), ...answers });
    render(<PictureMakerSection bridge={bridge} />);
    return { section: within(await screen.findByRole('region', { name: en.modelPicturesTitle })), asked };
  };

  it('is off until the person picks a model of a provider whose key is saved', async () => {
    const { section, asked } = await open({ providers: [OPENAI, XAI], chosen: null });
    const select = await section.findByRole('combobox', { name: en.modelPicturesModel });
    expect(select).toHaveDisplayValue(en.modelPicturesOff);
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual([en.modelPicturesOff, 'gpt-image-2.6-flare', 'gpt-image-2.6-sunburst']);
    expect(within(select).getByRole('group', { name: 'OpenAI' })).toBeInTheDocument();
    await userEvent.selectOptions(select, 'gpt-image-2.6-sunburst');
    expect(asked).toContainEqual(['pictures.set', { provider: 'openai', model: 'gpt-image-2.6-sunburst' }]);
    expect(await section.findByText(en.modelPicturesOnHint)).toBeInTheDocument();
    await userEvent.selectOptions(select, en.modelPicturesOff);
    expect(asked).toContainEqual(['pictures.set', { off: true }]);
  });

  it('without a key it says whose key is needed and goes to where one is pasted', async () => {
    const { section } = await open({ providers: [{ ...OPENAI, connected: false }, XAI], chosen: null });
    render(<details data-api-keys-advanced=""><summary>Keys</summary><div data-model-api="openai"><button type="button">Paste OpenAI key</button></div></details>);
    expect(await section.findByText(en.modelPicturesNoKey)).toBeInTheDocument();
    expect(section.queryByRole('combobox')).not.toBeInTheDocument();
    await userEvent.click(section.getByRole('button', { name: en.modelPicturesAddKey }));
    expect(screen.getByRole('button', { name: 'Paste OpenAI key' })).toHaveFocus();
  });

  it('says so when the key of the picked model is gone', async () => {
    const { section } = await open({ providers: [OPENAI, XAI], chosen: { provider: 'xai', model: 'grok-imagine-image-2.0' } });
    expect(await section.findByText(en.modelPicturesKeyGone.replaceAll('{name}', 'xAI'))).toBeInTheDocument();
    expect(section.getByRole('combobox')).toHaveDisplayValue('grok-imagine-image-2.0');
  });

  it('a pick that is not saved goes back and says so', async () => {
    const { section } = await open({ providers: [OPENAI], chosen: null }, { 'pictures.set': vi.fn() });
    const select = await section.findByRole('combobox');
    await userEvent.selectOptions(select, 'gpt-image-2.6-flare');
    expect(await section.findByRole('alert')).toHaveTextContent(en.modelSaveFailed);
    await act(async () => {});
    expect(select).toHaveDisplayValue(en.modelPicturesOff);
  });
});
