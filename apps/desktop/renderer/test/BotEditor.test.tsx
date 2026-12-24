import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { BotEditor, type BotEditorDone } from '../src/bots/BotEditor';
import { createMockBridge, FULL_SKY_BOTS, SAMPLE_BOTS, type MockBridgeOptions } from '../src/mockBridge';
import type { BotSummary, BridgeChannel, MajarraBridge } from '../src/bridge';
import en from '../src/i18n/en.json';

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing test value');
  return value;
}

const GENERAL = must(SAMPLE_BOTS[0]);
const RESEARCHER = must(SAMPLE_BOTS[1]);

function Harness(props: {
  bridge: MajarraBridge;
  bot: BotSummary | null;
  bots: readonly BotSummary[];
  onDone: (done: BotEditorDone) => void;
  onNewChat: (bot: BotSummary) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        opener
      </button>
      {open && (
        <BotEditor
          bridge={props.bridge}
          bot={props.bot}
          bots={props.bots}
          onDone={props.onDone}
          onClose={() => setOpen(false)}
          onNewChat={props.onNewChat}
        />
      )}
    </>
  );
}

async function openEditor(
  opts: { bot?: BotSummary | null; bots?: readonly BotSummary[]; mock?: MockBridgeOptions } = {},
) {
  const bots = opts.bots ?? SAMPLE_BOTS;
  const mock = createMockBridge({ bots, ...opts.mock });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  const onDone = vi.fn<(done: BotEditorDone) => void>();
  const onNewChat = vi.fn<(bot: BotSummary) => void>();
  const user = userEvent.setup();
  render(
    <Harness
      bridge={bridge}
      bot={opts.bot ?? null}
      bots={bots}
      onDone={onDone}
      onNewChat={onNewChat}
    />,
  );
  await user.click(screen.getByRole('button', { name: 'opener' }));
  const dialog = screen.getByRole('dialog');
  return { user, dialog, invoke, onDone, onNewChat };
}

const calls = (invoke: ReturnType<typeof vi.fn>, channel: string) =>
  invoke.mock.calls.filter(([c]) => c === channel).map(([, p]) => p as Record<string, unknown>);

describe('P2-F2 bot editor: create', () => {
  it('is a modal dialog for a new bot, says how many there are, and starts in the name box', async () => {
    const { dialog } = await openEditor();
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAccessibleName(en.botEditorNew);
    expect(within(dialog).getByText('3 of 8 bots')).toBeInTheDocument();
    const name = within(dialog).getByRole('textbox', { name: 'Name' });
    expect(name).toHaveFocus();
    expect(name).toHaveAttribute('dir', 'auto');
    expect(name).toHaveAttribute('maxlength', '40');
    // The first free colour: sky, oasis and rose are taken.
    expect(within(dialog).getByRole('radio', { name: 'Gold' })).toHaveAttribute('aria-checked', 'true');
  });

  it('creates the bot with every field, then closes and gives focus back', async () => {
    const { user, dialog, invoke, onDone } = await openEditor();
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Translator');
    expect(within(dialog).getByText('10 / 40')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('radio', { name: 'Ember' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Role' }), 'Translate between Arabic and English.');
    await user.click(within(dialog).getByRole('radio', { name: 'Sonnet' }));
    await user.click(within(dialog).getByRole('radio', { name: /Ask every time/ }));
    await user.click(within(dialog).getByRole('radio', { name: 'Brief' }));
    await user.click(within(dialog).getByRole('button', { name: 'Create bot' }));

    expect(calls(invoke, 'bot.create')).toEqual([
      {
        name: 'Translator',
        avatar: 'ember',
        rolePrompt: 'Translate between Arabic and English.',
        description: '',
        engine: 'claude',
        model: 'sonnet',
        approvalLevel: 'ask_always',
        budgetDaily: null,
        tone: 'brief',
        fallbacks: [],
        lightModel: null,
        skipFullPlan: false,
      },
    ]);
    expect(onDone).toHaveBeenCalledWith({ kind: 'created', bot: expect.objectContaining({ name: 'Translator' }) });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'opener' })).toHaveFocus();
  });

  it('shows the name taken inline, keeps the form, and clears it when the name changes', async () => {
    const { user, dialog, invoke, onDone } = await openEditor();
    const name = within(dialog).getByRole('textbox', { name: 'Name' });
    await user.type(name, 'general');
    await user.keyboard('{Enter}');
    expect(calls(invoke, 'bot.create')).toHaveLength(1);
    expect(onDone).not.toHaveBeenCalled();
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAccessibleDescription(expect.stringContaining('You already have a bot called “general”. Pick another name.'));
    expect(name).toHaveFocus();
    await user.type(name, ' 2');
    expect(name).not.toHaveAttribute('aria-invalid');
    expect(within(dialog).queryByText(/already have a bot/)).toBeNull();
  });

  it('refuses a blank name without a call', async () => {
    const { user, dialog, invoke } = await openEditor();
    await user.click(within(dialog).getByRole('button', { name: 'Create bot' }));
    expect(calls(invoke, 'bot.create')).toHaveLength(0);
    const name = within(dialog).getByRole('textbox', { name: 'Name' });
    expect(name).toHaveAccessibleDescription(expect.stringContaining('Give it a name first.'));
    expect(name).toHaveFocus();
  });

  it('checks another model id like the schema before sending', async () => {
    const { user, dialog, invoke } = await openEditor();
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Coder');
    await user.click(within(dialog).getByRole('radio', { name: 'Another model' }));
    const model = within(dialog).getByRole('textbox', { name: 'Model name' });
    await user.type(model, '-p');
    await user.click(within(dialog).getByRole('button', { name: 'Create bot' }));
    expect(calls(invoke, 'bot.create')).toHaveLength(0);
    expect(model).toHaveFocus();
    expect(model).toHaveAttribute('aria-invalid', 'true');
    await user.clear(model);
    await user.type(model, 'claude-opus-4-1');
    await user.click(within(dialog).getByRole('button', { name: 'Create bot' }));
    expect(calls(invoke, 'bot.create')[0]).toMatchObject({ model: 'claude-opus-4-1' });
  });

  it('picks the engine the bot runs on; on Copilot only its default or a typed model are offered', async () => {
    const { user, dialog, invoke } = await openEditor({ mock: { installedEngines: ['copilot'] } });
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Pilot');
    const engines = within(dialog).getByRole('group', { name: 'Runs on' });
    expect(within(engines).getByRole('radio', { name: 'Claude Code' })).toBeChecked();
    await user.click(within(dialog).getByRole('radio', { name: 'Sonnet' }));
    await user.click(await within(engines).findByRole('radio', { name: 'GitHub Copilot' }));
    expect(within(dialog).queryByRole('radio', { name: 'Sonnet' })).toBeNull();
    expect(within(dialog).getByRole('radio', { name: "Copilot's default" })).toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'Create bot' }));
    expect(calls(invoke, 'bot.create')[0]).toMatchObject({ engine: 'copilot', model: null });
  });

  it('offers OpenCode and Copilot only once main finds them installed (P3-B6)', async () => {
    const { dialog } = await openEditor();
    const engines = within(dialog).getByRole('group', { name: 'Runs on' });
    expect(within(engines).queryByRole('radio', { name: 'OpenCode' })).toBeNull();
    expect(within(engines).queryByRole('radio', { name: 'GitHub Copilot' })).toBeNull();
  });

  it('keeps Copilot on a bot that runs on it, even when it is not found now', async () => {
    const onCopilot: BotSummary = { ...RESEARCHER, engine: 'copilot', model: null };
    const { dialog } = await openEditor({ bot: onCopilot, bots: [GENERAL, onCopilot] });
    const engines = within(dialog).getByRole('group', { name: 'Runs on' });
    expect(within(engines).getByRole('radio', { name: 'GitHub Copilot' })).toBeChecked();
  });

  it('sorts the engines into coding tools, model APIs and models on this PC', async () => {
    const { dialog } = await openEditor({ mock: { installedEngines: ['copilot', 'opencode'], accounts: [] } });
    const engines = within(dialog).getByRole('group', { name: 'Runs on' });
    const names = (group: string) =>
      within(within(engines).getByRole('group', { name: group }))
        .getAllByRole('radio')
        .map((r) => r.closest('label')?.textContent);
    await within(engines).findByRole('radio', { name: 'OpenCode' });
    // The one the bot starts on stands over the fold; the rest are sorted under More engines.
    expect(names('Coding tools on this PC')).toEqual(['Codex', 'GitHub Copilot', 'OpenCode']);
    expect(names('Model APIs, with your own key')).toContain('Anthropic API');
    expect(names('Model APIs, with your own key')).not.toContain('Ollama');
    expect(names('Models on this PC')).toEqual(['Ollama', 'LM Studio']);
    expect(names('Coding agents in the cloud')).toEqual(['Devin']);
  });

  it('shows the engines that are signed in, and folds the rest under More engines', async () => {
    const plan = { planName: null, limitPercent: 100, capUsd: null, capTokens: null, ownProfile: false, needsSignIn: false, usage: { percent: null, source: 'none' as const, resetsAt: null, monthUsd: 0, monthTokens: 0 } };
    const accounts = [
      { ...plan, accountId: 'a1', kind: 'codex_plan' as const, engine: 'codex', company: 'OpenAI', label: 'Codex' },
      { ...plan, accountId: 'a2', kind: 'api_key' as const, engine: 'groq', company: 'Groq', label: 'Groq', needsSignIn: true },
    ];
    const { user, dialog } = await openEditor({ mock: { accounts } });
    const engines = within(dialog).getByRole('group', { name: en.botGroupRuns });
    const folded = (name: string) => within(engines).getByRole('radio', { name }).closest('details');
    await waitFor(() => expect(folded('Codex')).toBeNull());
    expect(folded('Claude Code')).toBeNull();
    // Signed out, so it waits with the rest.
    expect(folded('Groq')).not.toBeNull();
    expect(folded('Groq')).not.toHaveAttribute('open');
    await user.click(within(engines).getByText(en.botEngineMore));
    await user.click(within(engines).getByRole('radio', { name: 'Groq' }));
    // The pick stays where it was pressed, and the fold says it when closed.
    expect(within(engines).getByRole('radio', { name: 'Groq' })).toHaveFocus();
    expect(within(engines).getByText(en.botEngineMorePicked.replace('{engine}', 'Groq'))).toBeInTheDocument();
  });

  it('a bot can run on Devin, which picks its own model, and says where Devin runs and who bills it', async () => {
    const { user, dialog, invoke } = await openEditor();
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Shipper');
    const engines = within(dialog).getByRole('group', { name: 'Runs on' });
    expect(within(dialog).queryByText(/Devin runs on Cognition's servers/)).toBeNull();
    await user.click(within(engines).getByRole('radio', { name: 'Devin' }));
    expect(within(dialog).getByText(/Devin runs on Cognition's servers, not on this PC, and is billed by Devin in ACUs/)).toBeInTheDocument();
    expect(within(dialog).getByRole('radio', { name: "Devin's choice" })).toBeChecked();
    expect(within(dialog).queryByRole('radio', { name: 'Another model' })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Create bot' }));
    expect(calls(invoke, 'bot.create')[0]).toMatchObject({ engine: 'devin', model: null });
  });

  it('a bot can run on an installed OpenCode, on the model set in OpenCode (P3-B6)', async () => {
    const { user, dialog, invoke } = await openEditor({ mock: { installedEngines: ['opencode'] } });
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Coder');
    const engines = within(dialog).getByRole('group', { name: 'Runs on' });
    await user.click(await within(engines).findByRole('radio', { name: 'OpenCode' }));
    expect(within(dialog).getByRole('radio', { name: "OpenCode's model" })).toBeChecked();
    expect(within(dialog).queryByRole('radio', { name: 'Another model' })).toBeNull();
    expect(within(dialog).getByText('Uses the model you picked in OpenCode. To change it, change it in OpenCode.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Create bot' }));
    expect(calls(invoke, 'bot.create')[0]).toMatchObject({ engine: 'opencode', model: null });
  });

  it('keeps OpenCode on a bot that runs on it, even when it is not found now (P3-B6)', async () => {
    const onOpenCode: BotSummary = { ...RESEARCHER, engine: 'opencode', model: null };
    const { dialog } = await openEditor({ bot: onOpenCode, bots: [GENERAL, onOpenCode] });
    const engines = within(dialog).getByRole('group', { name: 'Runs on' });
    expect(within(engines).getByRole('radio', { name: 'OpenCode' })).toBeChecked();
  });

  it('a bot can run on Codex with a model its ChatGPT plan offers', async () => {
    const { user, dialog, invoke } = await openEditor();
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Builder');
    await user.click(within(within(dialog).getByRole('group', { name: 'Runs on' })).getByRole('radio', { name: 'Codex' }));
    expect(within(dialog).getByRole('radio', { name: "Codex's default" })).toBeChecked();
    expect(within(dialog).getByText('Leave the default, or type a model your ChatGPT plan offers in Codex.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('radio', { name: 'Another model' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Model name' }), 'gpt-5.1-codex');
    await user.click(within(dialog).getByRole('button', { name: 'Create bot' }));
    expect(calls(invoke, 'bot.create')[0]).toMatchObject({ engine: 'codex', model: 'gpt-5.1-codex' });
  });

  it('names the engine choices and groups the tools on this computer', async () => {
    const { dialog } = await openEditor({ mock: { accounts: [] } });
    const engines = within(dialog).getByRole('group', { name: en.botGroupRuns });
    expect(within(engines).getByRole('radio', { name: 'Codex' })).toBeInTheDocument();
    expect(within(engines).getByRole('group', { name: en.botEngineGroupTools })).toBeInTheDocument();
  });

  it('explains each approval level, and warns honestly about Just do it', async () => {
    const { user, dialog } = await openEditor();
    expect(within(dialog).getByRole('radio', { name: /Ask for risky steps/ })).toBeChecked();
    expect(within(dialog).queryByText(/won't wait for you/)).toBeNull();
    const just = within(dialog).getByRole('radio', { name: /Just do it/ });
    await user.click(just);
    expect(just).toHaveAccessibleDescription(
      "It won't wait for you on most steps. Pick this only for a bot you trust with your files and apps. Stop all bots still halts it.",
    );
    expect(within(dialog).getByText(/Commands, passwords and keys, anything outside its folder/)).toBeInTheDocument();
  });

  it('counts the role prompt to 4000', async () => {
    const { user, dialog } = await openEditor();
    const role = within(dialog).getByRole('textbox', { name: 'Role' });
    expect(role).toHaveAttribute('maxlength', '4000');
    await user.type(role, 'abc');
    expect(role).toHaveAccessibleDescription(expect.stringContaining('3 / 4000'));
  });
});

describe('P3-B7 bot editor: backups', () => {
  it('adds up to two backups in order, each an engine and an optional model, and sends them with the bot', async () => {
    const { user, dialog, invoke } = await openEditor();
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Writer');
    const add = within(dialog).getByRole('button', { name: 'Add a backup' });
    await user.click(add);
    // The first engine the bot doesn't use yet, with focus on it.
    const first = within(dialog).getByRole('combobox', { name: 'Backup 1' });
    expect(first).toHaveValue('codex');
    expect(first).toHaveFocus();
    await user.type(within(dialog).getByRole('textbox', { name: 'Backup 1 model' }), 'gpt-5-mini');
    await user.click(within(dialog).getByRole('button', { name: 'Add a backup' }));
    const second = within(dialog).getByRole('combobox', { name: 'Backup 2' });
    // Copilot isn't installed here, so the next engine is the first model API, under its own heading.
    expect(second).toHaveValue('anthropic');
    expect(within(second).getByRole('group', { name: 'Model APIs, with your own key' })).toBeInTheDocument();
    // Two is the most.
    expect(within(dialog).queryByRole('button', { name: 'Add a backup' })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Remove backup 2' }));
    expect(within(dialog).queryByRole('combobox', { name: 'Backup 2' })).toBeNull();
    expect(within(dialog).getByRole('combobox', { name: 'Backup 1' })).toHaveFocus();
    await user.click(within(dialog).getByRole('button', { name: 'Create bot' }));
    expect(calls(invoke, 'bot.create')[0]).toMatchObject({ fallbacks: [{ engine: 'codex', model: 'gpt-5-mini' }] });
  });

  it('offers an installed OpenCode as a backup, on its own model (P3-B6)', async () => {
    const { user, dialog, invoke } = await openEditor({ mock: { installedEngines: ['opencode'] } });
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Writer');
    // Wait until main has answered which engines are installed.
    await within(within(dialog).getByRole('group', { name: 'Runs on' })).findByRole('radio', { name: 'OpenCode' });
    await user.click(within(dialog).getByRole('button', { name: 'Add a backup' }));
    const backup = within(dialog).getByRole('combobox', { name: 'Backup 1' });
    expect(within(backup).getByRole('option', { name: 'OpenCode' })).toBeInTheDocument();
    await user.type(within(dialog).getByRole('textbox', { name: 'Backup 1 model' }), 'gpt-5-mini');
    await user.selectOptions(backup, 'opencode');
    const model = within(dialog).getByRole('textbox', { name: 'Backup 1 model' });
    expect(model).toBeDisabled();
    expect(model).toHaveValue('');
    await user.click(within(dialog).getByRole('button', { name: 'Create bot' }));
    expect(calls(invoke, 'bot.create')[0]).toMatchObject({ fallbacks: [{ engine: 'opencode', model: null }] });
  });

  it('does not offer OpenCode as a backup when it is not installed (P3-B6)', async () => {
    const { user, dialog } = await openEditor();
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Writer');
    await user.click(within(dialog).getByRole('button', { name: 'Add a backup' }));
    expect(within(within(dialog).getByRole('combobox', { name: 'Backup 1' })).queryByRole('option', { name: 'OpenCode' })).toBeNull();
  });

  it('refuses a backup that repeats the bot itself, shows why and puts focus on it', async () => {
    const { user, dialog, invoke } = await openEditor();
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Writer');
    await user.click(within(dialog).getByRole('button', { name: 'Add a backup' }));
    const engine = within(dialog).getByRole('combobox', { name: 'Backup 1' });
    await user.selectOptions(engine, 'claude');
    await user.click(within(dialog).getByRole('button', { name: 'Create bot' }));
    expect(calls(invoke, 'bot.create')).toHaveLength(0);
    expect(
      within(dialog).getByText("Each backup must differ from the bot's own engine and model and from the other backup."),
    ).toBeInTheDocument();
    expect(engine).toHaveAttribute('aria-invalid', 'true');
    expect(engine).toHaveFocus();
  });

  it('an edit sends only the backups, with a blank model as the default', async () => {
    const { user, dialog, invoke } = await openEditor({ bot: RESEARCHER });
    await user.click(within(dialog).getByRole('button', { name: 'Add a backup' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(calls(invoke, 'bot.update')).toEqual([{ botId: RESEARCHER.id, fallbacks: [{ engine: 'codex', model: null }] }]);
  });
});

describe('P3-B12 bot editor: spread work across my plans', () => {
  const OPTION = 'When its plan is out of room, use a backup right away';

  it('offers the option only once the bot has a backup, off by default, and sends it with the bot', async () => {
    const { user, dialog, invoke } = await openEditor();
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Spread');
    expect(within(dialog).queryByRole('checkbox', { name: OPTION })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Add a backup' }));
    const option = within(dialog).getByRole('checkbox', { name: OPTION });
    expect(option).not.toBeChecked();
    expect(option).toHaveAccessibleDescription(/last reported/);
    await user.click(option);
    await user.click(within(dialog).getByRole('button', { name: 'Create bot' }));
    expect(calls(invoke, 'bot.create')[0]).toMatchObject({ fallbacks: [{ engine: 'codex', model: null }], skipFullPlan: true });
  });

  it('an edit sends only the option; removing the last backup turns it off', async () => {
    const { user, dialog, invoke } = await openEditor({
      bot: { ...RESEARCHER, fallbacks: [{ engine: 'codex', model: null }], skipFullPlan: false },
    });
    await user.click(within(dialog).getByRole('checkbox', { name: OPTION }));
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(calls(invoke, 'bot.update')).toEqual([{ botId: RESEARCHER.id, skipFullPlan: true }]);
  });

  it('drops the option with the last backup', async () => {
    const { user, dialog, invoke } = await openEditor({
      bot: { ...RESEARCHER, fallbacks: [{ engine: 'codex', model: null }], skipFullPlan: true },
    });
    await user.click(within(dialog).getByRole('button', { name: 'Remove backup 1' }));
    expect(within(dialog).queryByRole('checkbox', { name: OPTION })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(calls(invoke, 'bot.update')).toEqual([{ botId: RESEARCHER.id, fallbacks: [], skipFullPlan: false }]);
  });

  it('is not offered on a model API, which has no plan to run out of', async () => {
    const { user, dialog } = await openEditor();
    await user.click(within(within(dialog).getByRole('group', { name: 'Runs on' })).getByRole('radio', { name: 'OpenAI API' }));
    await user.click(within(dialog).getByRole('button', { name: 'Add a backup' }));
    expect(within(dialog).queryByRole('checkbox', { name: OPTION })).toBeNull();
  });

  it('a new backup is not set to be used at once', async () => {
    const { user, dialog } = await openEditor({});
    await user.click(within(dialog).getByRole('button', { name: en.botFallbackAdd }));
    expect(within(dialog).getByRole('checkbox', { name: en.botSkipFullPlanLabel })).not.toBeChecked();
  });
});

describe('P3-B7 bot editor: light model', () => {
  it('offers a light model only on an API engine and sends it with the bot', async () => {
    const { user, dialog, invoke } = await openEditor();
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Quick');
    // A subscription CLI is never rerouted, so Claude Code has no light model.
    expect(within(dialog).queryByRole('textbox', { name: 'For short messages, use' })).toBeNull();
    const engines = within(dialog).getByRole('group', { name: 'Runs on' });
    await user.click(within(engines).getByRole('radio', { name: 'OpenAI API' }));
    await user.click(within(dialog).getByRole('radio', { name: 'Another model' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Model name' }), 'gpt-5');
    await user.type(within(dialog).getByRole('textbox', { name: 'For short messages, use' }), 'gpt-5-mini');
    await user.click(within(dialog).getByRole('button', { name: 'Create bot' }));
    expect(calls(invoke, 'bot.create')[0]).toMatchObject({ engine: 'openai', model: 'gpt-5', lightModel: 'gpt-5-mini' });
  });

  it('refuses a light model that is the bot model, shows why and puts focus on it', async () => {
    const { user, dialog, invoke } = await openEditor();
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Quick');
    await user.click(within(within(dialog).getByRole('group', { name: 'Runs on' })).getByRole('radio', { name: 'Ollama' }));
    await user.click(within(dialog).getByRole('radio', { name: 'Another model' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Model name' }), 'qwen3:4b');
    const light = within(dialog).getByRole('textbox', { name: 'For short messages, use' });
    await user.type(light, 'qwen3:4b');
    await user.click(within(dialog).getByRole('button', { name: 'Create bot' }));
    expect(calls(invoke, 'bot.create')).toHaveLength(0);
    expect(within(dialog).getByText("The light model must differ from the bot's own model.")).toBeInTheDocument();
    expect(light).toHaveAttribute('aria-invalid', 'true');
    expect(light).toHaveFocus();
  });

  it('moving to a subscription CLI drops the light model', async () => {
    const { user, dialog, invoke } = await openEditor();
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Quick');
    const engines = within(dialog).getByRole('group', { name: 'Runs on' });
    await user.click(within(engines).getByRole('radio', { name: 'Groq' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'For short messages, use' }), 'llama-3.1-8b-instant');
    await user.click(within(engines).getByRole('radio', { name: 'Codex' }));
    expect(within(dialog).queryByRole('textbox', { name: 'For short messages, use' })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Create bot' }));
    expect(calls(invoke, 'bot.create')[0]).toMatchObject({ engine: 'codex', lightModel: null });
  });
});

describe('bot editor: a plan has limits, a key has money', () => {
  const ENGINES = [
    { engine: 'claude', model: 'claude-opus-4-5', runs: 2, costedRuns: 2, costUsd: 0.5, costEstimated: false },
    { engine: 'openai', model: 'gpt-5', runs: 1, costedRuns: 1, costUsd: 0.36, costEstimated: false },
    { engine: 'openai', model: 'gpt-5-mini', runs: 5, costedRuns: 4, costUsd: 0.04, costEstimated: true },
  ];
  const RESETS = Date.now() + 3_600_000;
  const plan = (over: object) => ({ engine: 'claude' as const, usedPercent: 62, windowMins: 300, resetsAt: RESETS, reportedAt: RESETS - 1, limitedAt: null, limitedUntil: null, full: false, ...over });
  const usage = (plans: ReturnType<typeof plan>[]) => ({ usage: { runs: {}, daily: () => [], engines: () => ENGINES, plans: () => plans } });
  const engine = async (user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement, name: string) =>
    user.click(within(within(dialog).getByRole('group', { name: en.botGroupRuns })).getByRole('radio', { name }));
  const cap = (dialog: HTMLElement) => within(dialog).queryByRole('group', { name: en.botBudgetLabel });

  it('on a plan it says how much of the plan is used, and never a price or a money cap', async () => {
    const { user, dialog } = await openEditor({ mock: usage([plan({}), plan({ engine: 'codex', usedPercent: null, resetsAt: null, limitedAt: RESETS - 9_000_000, limitedUntil: RESETS, full: true })]) });
    const room = () => within(dialog).getByTestId('plan-room');
    expect(await within(room()).findByText(/62% of this 5-hour window used, resets/)).toBeInTheDocument();
    expect(room()).toHaveTextContent(en.botPlanCovers);
    await engine(user, dialog, 'Codex');
    expect(room()).toHaveTextContent(/Limit reached, room again at/);
    for (const text of [/\$/, new RegExp(en.botBudgetAmount)]) expect(within(dialog).queryByText(text)).toBeNull();
    expect(within(dialog).queryByTestId('run-cost')).toBeNull();
    expect(cap(dialog)).toBeNull();
  });

  it('on a plan whose tool has reported nothing it still says that the plan sets the limits', async () => {
    const { dialog } = await openEditor({ mock: { fail: { 'usage.plans': 'INTERNAL' } } });
    expect(within(dialog).getByTestId('plan-room')).toHaveTextContent(en.botPlanCovers);
  });

  it('on a key it shows what a run on the picked model cost, and takes a daily cap', async () => {
    const { user, dialog, invoke } = await openEditor({ mock: usage([plan({})]) });
    const cost = () => within(dialog).getByTestId('run-cost');
    expect(calls(invoke, 'usage.engines')).toEqual([{ days: 30 }]);
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Keyed');
    await engine(user, dialog, 'OpenAI API');
    // Only the runs that reported a cost count, and an estimate says so.
    await waitFor(() => expect(cost()).toHaveTextContent('About $0.08 a run, the average of 5 runs in the last 30 days. This is an estimate.'));
    await user.click(within(dialog).getByRole('radio', { name: 'Another model' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Model name' }), 'gpt-5');
    expect(cost()).toHaveTextContent('About $0.36 a run, the average of 1 run in the last 30 days.');
    expect(within(dialog).queryByTestId('plan-room')).toBeNull();
    await engine(user, dialog, 'Groq');
    expect(cost()).toHaveTextContent("No runs in the last 30 days. Each run is billed to your key at Groq's prices.");

    const spending = within(dialog).getByRole('group', { name: en.botBudgetLabel });
    expect(spending.closest('details')).toBeNull();
    await user.click(within(spending).getByRole('radio', { name: 'Daily cap' }));
    expect(within(spending).getByRole('textbox', { name: 'US dollars a day' })).toHaveFocus();
    await user.keyboard('lots');
    await user.click(within(dialog).getByRole('button', { name: 'Create bot' }));
    expect(within(spending).getByRole('textbox', { name: 'US dollars a day' })).toHaveFocus();
    expect(within(spending).getByText(en.botBudgetInvalid)).toBeInTheDocument();
    expect(calls(invoke, 'bot.create')).toHaveLength(0);
    await user.keyboard('{Control>}a{/Control}3.5');
    await user.click(within(dialog).getByRole('button', { name: 'Create bot' }));
    expect(calls(invoke, 'bot.create')[0]).toMatchObject({ engine: 'groq', budgetDaily: 3.5 });
  });

  it('a model on this PC is free and has neither', async () => {
    const { user, dialog } = await openEditor();
    await engine(user, dialog, 'Ollama');
    expect(within(dialog).getByTestId('run-cost')).toHaveTextContent('Free: it runs on this PC.');
    expect(cap(dialog)).toBeNull();
    expect(within(dialog).queryByTestId('plan-room')).toBeNull();
  });

  it('OpenCode has no cap to set, and says where its spending is limited', async () => {
    const { user, dialog } = await openEditor({ mock: { installedEngines: ['opencode'] } });
    expect(within(dialog).queryByText(en.openCodeSpending)).toBeNull();
    await user.click(await within(dialog).findByRole('radio', { name: 'OpenCode' }));
    expect(cap(dialog)).toBeNull();
    expect(within(dialog).getByText(en.openCodeSpending)).toBeInTheDocument();
  });

  it('a backup on a key brings the cap with it, beside the backup', async () => {
    const { user, dialog } = await openEditor();
    await user.click(within(dialog).getByRole('button', { name: 'Add a backup' }));
    expect(cap(dialog)).toBeNull();
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Backup 1' }), 'anthropic');
    expect(cap(dialog)?.closest('details')).not.toBeNull();
  });

  it('a cap from before is kept on a plan, said in words, and goes only when the person removes it', async () => {
    const { user, dialog, invoke } = await openEditor({ bot: RESEARCHER });
    const kept = () => within(dialog).queryByText(en.botCapKept.replace('{amount}', '2'));
    expect(kept()).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: en.botCapRemove }));
    expect(kept()).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(calls(invoke, 'bot.update')).toEqual([{ botId: RESEARCHER.id, budgetDaily: null }]);
  });

  it('a half-typed cap does not follow the bot to a plan, where nothing could fix it', async () => {
    const { user, dialog, invoke } = await openEditor();
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Mover');
    await engine(user, dialog, 'Groq');
    await user.click(within(dialog).getByRole('radio', { name: 'Daily cap' }));
    await engine(user, dialog, 'Claude Code');
    await user.click(within(dialog).getByRole('button', { name: 'Create bot' }));
    expect(calls(invoke, 'bot.create')[0]).toMatchObject({ engine: 'claude', budgetDaily: null });
  });
});

describe('P2-F2 bot editor: planet picker', () => {
  it('is a radio group with one tab stop; arrows move along it', async () => {
    const { user, dialog } = await openEditor({ bots: [] });
    const group = within(dialog).getByRole('radiogroup', { name: 'Planet' });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((r) => r.textContent)).toEqual(['Sky', 'Oasis', 'Rose', 'Gold', 'Ember', 'Violet', 'Silver', 'Sulphur']);
    expect(radios.map((r) => r.tabIndex)).toEqual([0, -1, -1, -1, -1, -1, -1, -1]);
    await user.click(must(radios[0]));
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(within(group).getByRole('radio', { name: 'Rose' })).toHaveFocus();
    expect(within(group).getByRole('radio', { name: 'Rose' })).toHaveAttribute('aria-checked', 'true');
    await user.keyboard('{ArrowLeft}{End}');
    expect(within(group).getByRole('radio', { name: 'Sulphur' })).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(within(group).getByRole('radio', { name: 'Sky' })).toHaveFocus();
  });
});

describe('P2-F2 bot editor: limit', () => {
  it('at 8 bots says why and does not create', async () => {
    const { user, dialog, invoke } = await openEditor({ bots: FULL_SKY_BOTS });
    expect(within(dialog).getByText('8 of 8 bots')).toBeInTheDocument();
    const create = within(dialog).getByRole('button', { name: 'Create bot' });
    expect(create).toHaveAttribute('aria-disabled', 'true');
    expect(create).toHaveAccessibleDescription(
      en.botsFull,
    );
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Ninth');
    await user.click(create);
    expect(calls(invoke, 'bot.create')).toHaveLength(0);
  });

  it('says so if main answers BOT_LIMIT anyway', async () => {
    const { user, dialog } = await openEditor({ mock: { fail: { 'bot.create': 'BOT_LIMIT' } } });
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Ninth');
    await user.click(within(dialog).getByRole('button', { name: 'Create bot' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(en.botsFull);
  });
});

describe('P2-F2 bot editor: edit and delete', () => {
  it('opens on the bot, its name isolated in the title, and saves only what changed', async () => {
    const { user, dialog, invoke, onDone } = await openEditor({ bot: RESEARCHER });
    expect(dialog).toHaveAccessibleName('Edit Researcher');
    expect(within(dialog).getByRole('heading', { level: 2 }).querySelector('bdi')).toHaveTextContent('Researcher');
    expect(within(dialog).getByRole('textbox', { name: 'Name' })).toHaveValue('Researcher');
    expect(within(dialog).getByRole('radio', { name: 'Oasis' })).toHaveAttribute('aria-checked', 'true');
    await user.click(within(dialog).getByRole('radio', { name: en.toneDefault }));
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(calls(invoke, 'bot.update')).toEqual([{ botId: RESEARCHER.id, tone: null }]);
    expect(onDone).toHaveBeenCalledWith({ kind: 'saved', bot: expect.objectContaining({ tone: null }) });
  });

  it('saving nothing changed just closes, with no call', async () => {
    const { user, dialog, invoke, onDone } = await openEditor({ bot: GENERAL });
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(calls(invoke, 'bot.update')).toHaveLength(0);
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('renaming onto another bot’s name is refused inline', async () => {
    const { user, dialog } = await openEditor({ bot: GENERAL });
    const name = within(dialog).getByRole('textbox', { name: 'Name' });
    await user.clear(name);
    await user.type(name, 'Researcher{Enter}');
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(within(dialog).getByText('You already have a bot called “Researcher”. Pick another name.')).toBeInTheDocument();
  });

  it('asks before deleting, with "Keep it" first, and says chats stay and it leaves rooms', async () => {
    const { user, dialog, invoke, onDone } = await openEditor({ bot: GENERAL });
    await user.click(within(dialog).getByRole('button', { name: 'Delete bot' }));
    const question = within(dialog).getByRole('group', { name: 'Delete General?' });
    expect(question).toHaveTextContent("If it has chats, they stay in your list with every message, and it's archived");
    expect(question).toHaveTextContent("It leaves every room it's in");
    expect(within(question).getByRole('button', { name: 'Keep it' })).toHaveFocus();
    // Escape backs out of the question first.
    await user.keyboard('{Escape}');
    expect(within(dialog).queryByRole('group', { name: 'Delete General?' })).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Delete bot' })).toHaveFocus();
    await user.keyboard('{Enter}');
    await user.click(within(dialog).getByRole('button', { name: 'Delete it' }));
    expect(calls(invoke, 'bot.delete')).toEqual([{ botId: GENERAL.id }]);
    expect(onDone).toHaveBeenCalledWith({ kind: 'deleted', bot: GENERAL, archived: false });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a bot deleted elsewhere closes the sheet and tells the owner', async () => {
    const { user, dialog, onDone } = await openEditor({ bot: GENERAL, mock: { fail: { 'bot.update': 'NOT_FOUND' } } });
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), '!');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(onDone).toHaveBeenCalledWith({ kind: 'gone' });
  });

  it('a failed save keeps the changes and says so', async () => {
    const { user, dialog } = await openEditor({ bot: GENERAL, mock: { fail: { 'bot.update': 'INTERNAL' } } });
    const name = within(dialog).getByRole('textbox', { name: 'Name' });
    await user.type(name, ' 2');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent("I couldn't save the bot.");
    expect(name).toHaveValue('General 2');
  });

  it('starts a new chat with the bot from the sheet', async () => {
    const { user, dialog, onNewChat } = await openEditor({ bot: RESEARCHER });
    await user.click(within(dialog).getByRole('button', { name: 'New chat with Researcher' }));
    expect(onNewChat).toHaveBeenCalledWith(RESEARCHER);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Escape closes and Tab wraps inside the sheet', async () => {
    const { user, dialog } = await openEditor({ bot: GENERAL });
    const close = within(dialog).getByRole('button', { name: /Close/ });
    close.focus();
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    // The last control of the page is at the foot, always in sight.
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.keyboard('{Tab}');
    expect(close).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'opener' })).toHaveFocus();
  });
});

describe('P12-B10 bot editor: draft from your words', () => {
  it('fills the form from the words, creates nothing until Create bot, then creates what was shown', async () => {
    const { user, dialog, invoke, onDone } = await openEditor();
    const words = within(dialog).getByRole('textbox', { name: 'Describe the bot' });
    const draftIt = within(dialog).getByRole('button', { name: 'Draft it' });
    expect(draftIt).toBeDisabled();
    await user.type(words, 'Watch my inbox for invoices');
    await user.click(draftIt);

    expect(calls(invoke, 'bot.draft')).toEqual([{ description: 'Watch my inbox for invoices' }]);
    expect(calls(invoke, 'bot.create')).toHaveLength(0);
    expect(onDone).not.toHaveBeenCalled();
    const name = within(dialog).getByRole('textbox', { name: 'Name' });
    expect(name).toHaveValue('Watch my inbox');
    expect(name).toHaveFocus();
    expect(within(dialog).getByRole('textbox', { name: 'Role' })).toHaveValue('Watch my inbox for invoices');
    expect(within(dialog).getByRole('status')).toHaveTextContent('Filled from your words as written.');

    await user.click(within(dialog).getByRole('button', { name: 'Create bot' }));
    expect(calls(invoke, 'bot.create')).toEqual([
      expect.objectContaining({ name: 'Watch my inbox', rolePrompt: 'Watch my inbox for invoices', approvalLevel: 'ask_risky' }),
    ]);
    expect(onDone).toHaveBeenCalledWith({ kind: 'created', bot: expect.objectContaining({ name: 'Watch my inbox' }) });
  });

  it("shows the model's level, budget, engine and tone in the form for the person to check", async () => {
    const mock = createMockBridge({ bots: SAMPLE_BOTS });
    const invoke = vi.fn(async (channel: BridgeChannel, payload: unknown) =>
      channel === 'bot.draft'
        ? {
            ok: true,
            data: {
              name: 'Trip planner',
              avatar: 'oasis',
              rolePrompt: 'You plan trips.',
              description: 'I plan trips.',
              engine: 'codex',
              approvalLevel: 'ask_always',
              budgetDaily: 4,
              tone: 'brief',
              source: 'model',
            },
          }
        : mock.invoke(channel, payload as never),
    );
    const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
    const user = userEvent.setup();
    render(
      <Harness bridge={bridge} bot={null} bots={SAMPLE_BOTS} onDone={vi.fn()} onNewChat={vi.fn()} />,
    );
    await user.click(screen.getByRole('button', { name: 'opener' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByRole('textbox', { name: 'Describe the bot' }), 'plans my trips');
    await user.keyboard('{Control>}{Enter}{/Control}');

    expect(within(dialog).getByRole('textbox', { name: 'Name' })).toHaveValue('Trip planner');
    expect(within(dialog).getByRole('textbox', { name: 'About' })).toHaveValue('I plan trips.');
    expect(within(dialog).getByRole('radio', { name: 'Oasis' })).toHaveAttribute('aria-checked', 'true');
    expect(within(dialog).getByRole('radio', { name: /Ask every time/ })).toBeChecked();
    // Codex runs on a plan, so the cap the words asked for is said, with a way to take it off.
    expect(within(dialog).getByText(en.botCapKept.replace('{amount}', '4'))).toBeInTheDocument();
    expect(within(dialog).getByRole('status')).toHaveTextContent('Drafted from your words.');
    expect(calls(invoke, 'bot.create')).toHaveLength(0);
  });

  it('a name and a planet picked first stay; the rest is filled in', async () => {
    const { user, dialog } = await openEditor();
    await user.type(within(dialog).getByRole('textbox', { name: en.botNameLabel }), 'Penny');
    await user.click(within(dialog).getByRole('radio', { name: en.planetViolet }));
    await user.type(within(dialog).getByRole('textbox', { name: en.botDescribeLabel }), 'Watch my inbox for invoices');
    await user.click(within(dialog).getByRole('button', { name: en.botDraftIt }));
    expect(within(dialog).getByRole('textbox', { name: en.botNameLabel })).toHaveValue('Penny');
    expect(within(dialog).getByRole('radio', { name: en.planetViolet })).toHaveAttribute('aria-checked', 'true');
    expect(within(dialog).getByRole('textbox', { name: en.botRoleLabel })).toHaveValue('Watch my inbox for invoices');
  });

  it('keeps the form and says so when the draft fails', async () => {
    const mock = createMockBridge({ bots: SAMPLE_BOTS });
    const invoke = vi.fn(async (channel: BridgeChannel, payload: unknown) =>
      channel === 'bot.draft' ? Promise.reject(new Error('gone')) : mock.invoke(channel, payload as never),
    );
    const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
    const user = userEvent.setup();
    render(<Harness bridge={bridge} bot={null} bots={SAMPLE_BOTS} onDone={vi.fn()} onNewChat={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'opener' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByRole('textbox', { name: en.botNameLabel }), 'Helper');
    await user.type(within(dialog).getByRole('textbox', { name: en.botDescribeLabel }), 'books my appointments');
    await user.click(within(dialog).getByRole('button', { name: en.botDraftIt }));
    expect(within(dialog).getByText(en.botDraftError)).toBeInTheDocument();
    expect(within(dialog).getByRole('textbox', { name: en.botNameLabel })).toHaveValue('Helper');
  });

  it('is only for a new bot', async () => {
    const edit = await openEditor({ bot: GENERAL });
    expect(within(edit.dialog).queryByRole('textbox', { name: 'Describe the bot' })).toBeNull();
  });

  it('is not offered at 8 bots', async () => {
    const { dialog } = await openEditor({ bots: FULL_SKY_BOTS });
    expect(within(dialog).queryByRole('textbox', { name: 'Describe the bot' })).toBeNull();
  });
});

describe('P12-B12 bot editor: about', () => {
  it('saves a new bot with its own line about itself', async () => {
    const { user, dialog, invoke } = await openEditor();
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Planner');
    const about = within(dialog).getByRole('textbox', { name: 'About' });
    expect(about).toHaveAttribute('maxlength', '300');
    expect(about).toHaveAccessibleDescription(expect.stringContaining('It uses this when someone asks who it is.'));
    await user.type(about, '  I plan trips.  ');
    await user.click(within(dialog).getByRole('button', { name: 'Create bot' }));
    expect(calls(invoke, 'bot.create')).toEqual([expect.objectContaining({ name: 'Planner', description: 'I plan trips.' })]);
  });

  it("shows a bot's line and sends only the line when only it changed", async () => {
    const { user, dialog, invoke } = await openEditor({ bot: GENERAL });
    const about = within(dialog).getByRole('textbox', { name: 'About' });
    expect(about).toHaveValue(GENERAL.description);
    await user.clear(about);
    await user.type(about, 'I help with anything.');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(calls(invoke, 'bot.update')).toEqual([{ botId: GENERAL.id, description: 'I help with anything.' }]);
  });
});

describe('P12-B13 bot packs', () => {
  const PACK = JSON.stringify({
    format: 'majarra.bot-pack',
    version: 1,
    title: 'Sales team',
    bots: [
      {
        name: 'General',
        avatar: 'gold',
        description: 'Finds leads',
        rolePrompt: 'Find leads.',
        tone: null,
        engine: 'claude',
        model: null,
        apps: ['hubspot'],
        approvalLevel: 'just_do_it',
      },
      {
        name: 'Closer',
        avatar: 'ember',
        description: '',
        rolePrompt: 'Write follow-ups.',
        tone: 'brief',
        engine: 'codex',
        model: null,
        apps: [],
        approvalLevel: 'ask_risky',
      },
    ],
  });

  it('checks a pasted pack, shows what it holds, creates nothing until Add, then adds each bot at Ask every time', async () => {
    const { user, dialog, invoke, onDone } = await openEditor();
    await user.click(within(dialog).getByRole('button', { name: 'Add bots from a pack' }));
    const text = within(dialog).getByRole('textbox', { name: 'Pack text' });
    await user.click(text);
    await user.paste(PACK);
    await user.click(within(dialog).getByRole('button', { name: 'Check the pack' }));

    const preview = within(dialog).getByRole('region', { name: 'Sales team' });
    expect(preview).toHaveTextContent('Community pack: anyone could have made it.');
    expect(preview).toHaveTextContent('2 bots in this pack');
    expect(preview).toHaveTextContent('These bots expect these apps: hubspot.');
    expect(preview).toHaveTextContent('Every bot starts at Ask every time');
    expect(calls(invoke, 'bot.packImport')).toHaveLength(0);

    await user.click(within(preview).getByRole('button', { name: 'Add these bots' }));
    expect(calls(invoke, 'bot.packImport')).toEqual([{ text: PACK }]);
    const done = onDone.mock.calls[0]?.[0];
    expect(done?.kind).toBe('imported');
    if (done?.kind !== 'imported') return;
    expect(done.title).toBe('Sales team');
    // "General" is taken, so it gets a free name; the pack's level is never kept.
    expect(done.bots.map((b) => [b.name, b.approvalLevel])).toEqual([
      ['General 2', 'ask_always'],
      ['Closer', 'ask_always'],
    ]);
  });

  it('refuses a pack that is not one, or holds a key, in words, and adds nothing', async () => {
    const { user, dialog, invoke } = await openEditor();
    await user.click(within(dialog).getByRole('button', { name: 'Add bots from a pack' }));
    const text = within(dialog).getByRole('textbox', { name: 'Pack text' });
    await user.click(text);
    await user.paste('{"hello": 1}');
    await user.click(within(dialog).getByRole('button', { name: 'Check the pack' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent("That isn't a Majarra bot pack");

    await user.clear(text);
    await user.paste(PACK.replace('Find leads.', 'Use sk-abcdefghijklmnopqrstuvwxyz'));
    await user.click(within(dialog).getByRole('button', { name: 'Check the pack' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('looks like a password or key');
    expect(calls(invoke, 'bot.packImport')).toHaveLength(0);
  });

  it('will not add a pack bigger than the room left', async () => {
    const bots = FULL_SKY_BOTS.slice(0, 7);
    const { user, dialog, invoke } = await openEditor({ bots });
    await user.click(within(dialog).getByRole('button', { name: 'Add bots from a pack' }));
    await user.click(within(dialog).getByRole('textbox', { name: 'Pack text' }));
    await user.paste(PACK);
    await user.click(within(dialog).getByRole('button', { name: 'Check the pack' }));
    const preview = within(dialog).getByRole('region', { name: 'Sales team' });
    expect(preview).toHaveTextContent('You have room for 1 more.');
    const add = within(preview).getByRole('button', { name: 'Add these bots' });
    expect(add).toHaveAttribute('aria-disabled', 'true');
    await user.click(add);
    expect(calls(invoke, 'bot.packImport')).toHaveLength(0);
  });

  it('copies one bot as a pack, with no budget or PC apps, and says so', async () => {
    // user-event puts its own clipboard on navigator for the test.
    const { user, dialog, invoke } = await openEditor({ bot: RESEARCHER });
    await user.click(within(dialog).getByRole('button', { name: 'Copy as a pack' }));
    expect(calls(invoke, 'bot.packExport')).toEqual([{ botIds: [RESEARCHER.id], title: RESEARCHER.name }]);
    const copied = JSON.parse(await navigator.clipboard.readText()) as { bots: Record<string, unknown>[] };
    expect(copied.bots[0]).toMatchObject({ name: RESEARCHER.name, apps: [] });
    expect(copied.bots[0]).not.toHaveProperty('budgetDaily');
    expect(within(dialog).getByRole('status')).toHaveTextContent('Copied.');
  });
});

describe('P12-B14 job and industry templates', () => {
  it('lists the job templates; one press checks it as a checked pack, Add makes its bots', async () => {
    const { user, dialog, invoke, onDone } = await openEditor({});
    await user.click(within(dialog).getByRole('button', { name: en.botPackImportOpen }));
    const group = await within(dialog).findByRole('group', { name: en.botTemplatesLabel });
    await user.click(within(group).getByRole('button', { name: new RegExp(en.botTemplateChief) }));

    const preview = await within(dialog).findByRole('region', { name: en.botTemplateChief });
    expect(preview).toHaveTextContent(en.botPackChecked);
    expect(preview).toHaveTextContent('gmail, google-calendar');
    expect(calls(invoke, 'bot.packImport')).toHaveLength(0);

    await user.click(within(preview).getByRole('button', { name: en.botPackAdd }));
    expect(onDone).toHaveBeenCalledWith({
      kind: 'imported',
      title: en.botTemplateChief,
      bots: [expect.objectContaining({ name: 'Chief of staff', approvalLevel: 'ask_always' })],
    });
  });

  it('a template changed by hand is a community pack', async () => {
    const { user, dialog } = await openEditor();
    await user.click(within(dialog).getByRole('button', { name: 'Add bots from a pack' }));
    const group = await within(dialog).findByRole('group', { name: 'Start from a template' });
    await user.click(within(group).getByRole('button', { name: /Sales outbound/ }));
    expect(await within(dialog).findByRole('region', { name: 'Sales outbound' })).toHaveTextContent('Checked pack');
    const text = within(dialog).getByRole<HTMLTextAreaElement>('textbox', { name: 'Pack text' });
    const mine = JSON.stringify({ ...(JSON.parse(text.value) as object), title: 'Sales outbound (mine)' });
    await user.clear(text);
    await user.paste(mine);
    await user.click(within(dialog).getByRole('button', { name: 'Check the pack' }));
    expect(await within(dialog).findByRole('region', { name: 'Sales outbound (mine)' })).toHaveTextContent('Community pack');
  });
});
