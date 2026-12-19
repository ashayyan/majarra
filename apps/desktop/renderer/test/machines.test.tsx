/** Machines (2026-12-19): add, check and remove machines in Settings, and pick one per bot. */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '../src/i18n';
import { createMockBridge, SAMPLE_BOTS } from '../src/mockBridge';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { MachinesSection, draftOf } from '../src/settings/MachinesSection';
import { MachinePicker } from '../src/settings/MachinePicker';
import { readCheck, readMachine } from '../src/settings/machines';
import en from '../src/i18n/en.json';
import ar from '../src/i18n/ar.json';

const BOT = SAMPLE_BOTS[0]?.id ?? '';

function bridgeWith(fail: Partial<Record<BridgeChannel, string>> = {}) {
  const mock = createMockBridge({ bots: SAMPLE_BOTS, fail });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { ...mock, channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  return { bridge, invoke };
}

const FORM = { kind: 'ssh', name: 'Box', distro: '', host: 'box.example.com', port: '22', user: 'me', keyFile: '', os: 'linux', workdir: '/home/me', container: '', context: '' } as const;

describe('machine copy', () => {
  it('every machine key is in both languages', () => {
    const keys = (o: object) => Object.keys(o).filter((k) => k.startsWith('machine'));
    expect(keys(ar).sort()).toEqual(keys(en).sort());
    expect(keys(en).length).toBeGreaterThan(50);
  });
});

describe('machine readers and the form', () => {
  it('reads machines and checks, refusing anything else', () => {
    expect(readMachine({ id: 'a', name: 'U', createdAt: 'x', kind: 'wsl', distro: 'Ubuntu' })).toMatchObject({ kind: 'wsl' });
    expect(readMachine({ id: 'a', name: 'U', createdAt: 'x', kind: 'local' })).toBeNull();
    expect(readCheck({ machineId: 'local', reachable: true, os: 'linux', clis: ['claude', 'evil'], problem: null })).toEqual({
      machineId: 'local',
      reachable: true,
      os: 'linux',
      clis: ['claude'],
      problem: null,
    });
    expect(readCheck({ machineId: 'local', reachable: false, os: null, clis: [], problem: 'boom' })).toBeNull();
  });

  it('builds the draft, or names the first field that is wrong', () => {
    expect(draftOf({ ...FORM })).toEqual({
      draft: { kind: 'ssh', name: 'Box', host: 'box.example.com', port: 22, user: 'me', keyFile: null, os: 'linux', workdir: '/home/me' },
    });
    expect(draftOf({ ...FORM, host: '-oProxyCommand=x' })).toEqual({ bad: 'machineBadHost' });
    expect(draftOf({ ...FORM, port: '70000' })).toEqual({ bad: 'machineBadPort' });
    expect(draftOf({ ...FORM, keyFile: 'id_rsa' })).toEqual({ bad: 'machineBadKeyFile' });
    expect(draftOf({ ...FORM, workdir: 'work' })).toEqual({ bad: 'machineBadFolder' });
    expect(draftOf({ ...FORM, os: 'windows', workdir: 'C:\\work' })).toMatchObject({ draft: { os: 'windows' } });
    expect(draftOf({ ...FORM, kind: 'docker', container: 'app', workdir: '/app' })).toEqual({
      draft: { kind: 'docker', name: 'Box', container: 'app', context: null, workdir: '/app' },
    });
    expect(draftOf({ ...FORM, kind: 'wsl', distro: '' })).toEqual({ bad: 'machineBadDistro' });
    expect(draftOf({ ...FORM, name: '  ' })).toEqual({ bad: 'machineBadName' });
  });
});

describe('MachinesSection', () => {
  const renderSection = (fail: Partial<Record<BridgeChannel, string>> = {}) => {
    const b = bridgeWith(fail);
    render(
      <I18nProvider locale="en">
        <MachinesSection bridge={b.bridge} />
      </I18nProvider>,
    );
    return { ...b, user: userEvent.setup() };
  };

  it('lists this PC, adds a server, checks it and removes it', async () => {
    const { user, invoke } = renderSection();
    expect(await screen.findByText(en.machineThisPc)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.machineAdd }));
    await user.type(screen.getByLabelText(en.machineName), 'Box');
    await user.type(screen.getByLabelText(en.machineHost), 'box.example.com');
    await user.type(screen.getByLabelText(en.machineUser), 'me');
    await user.type(screen.getByLabelText(en.machineFolder), '/home/me');
    await user.click(screen.getByRole('button', { name: en.machineSave }));
    expect(invoke).toHaveBeenCalledWith('machine.add', {
      draft: { kind: 'ssh', name: 'Box', host: 'box.example.com', port: 22, user: 'me', keyFile: null, os: 'linux', workdir: '/home/me' },
    });
    expect(await screen.findByText('Box')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText('claude').length).toBeGreaterThan(0));
    await user.click(screen.getByRole('button', { name: `${en.machineRemove} Box` }));
    expect(await screen.findByText(en.machineRemoved)).toBeInTheDocument();
    expect(screen.queryByText('Box')).not.toBeInTheDocument();
  });

  it('says what is wrong before sending, and what main refused', async () => {
    const { user, invoke } = renderSection({ 'machine.add': 'MACHINE_KEY_FILE' });
    await user.click(await screen.findByRole('button', { name: en.machineAdd }));
    await user.click(screen.getByRole('button', { name: en.machineSave }));
    expect(screen.getByRole('alert')).toHaveTextContent(en.machineBadName);
    expect(invoke).not.toHaveBeenCalledWith('machine.add', expect.anything());
    await user.type(screen.getByLabelText(en.machineName), 'Box');
    await user.type(screen.getByLabelText(en.machineHost), 'box');
    await user.type(screen.getByLabelText(en.machineUser), 'me');
    await user.type(screen.getByLabelText(en.machineFolder), '/home/me');
    await user.click(screen.getByRole('button', { name: en.machineSave }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.machineErrKeyFile);
  });

  it('checks this PC', async () => {
    const { user } = renderSection();
    const row = (await screen.findByText(en.machineThisPc)).closest('li');
    if (!row) throw new Error('no row');
    await user.click(within(row).getByRole('button', { name: en.machineCheck }));
    expect(await within(row).findByText('claude')).toBeInTheDocument();
  });
});

describe('MachinePicker', () => {
  it('picks a machine for the bot and saves it at once', async () => {
    const { bridge, invoke } = bridgeWith();
    await bridge.invoke('machine.add', { draft: { kind: 'wsl', name: 'Ubuntu', distro: 'Ubuntu-24.04' } });
    render(
      <I18nProvider locale="en">
        <MachinePicker bridge={bridge} botId={BOT} />
      </I18nProvider>,
    );
    const select = await screen.findByLabelText(en.machineWorksOn);
    await waitFor(() => expect(select).not.toBeDisabled());
    const user = userEvent.setup();
    await user.selectOptions(select, 'Ubuntu');
    expect(invoke).toHaveBeenCalledWith('machine.setForBot', { botId: BOT, machineId: expect.any(String) });
    await user.selectOptions(select, en.machineThisPc);
    expect(invoke).toHaveBeenLastCalledWith('machine.setForBot', { botId: BOT, machineId: null });
  });
});
