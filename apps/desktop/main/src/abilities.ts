import { pictureSupport, runsPrograms, type BotStore, type MachineStore, type RoomStore, type ThreadStore } from '@majarra/core';
import { isApiEngine, type IpcRequest, type Machine, type ModelTeam, type ModelToolsResponses } from '@majarra/shared';
import { godEngines } from './god-start.js';
import type { ChatWorkspace } from './workspace-tools.js';

/** What a chat with no bot and no pick of its own runs on. */
const PLAIN_ENGINE = 'claude';

export interface ChatEnginesDeps {
  readonly threads: Pick<ThreadStore, 'choice'>;
  readonly bots: Pick<BotStore, 'get' | 'threadConfig'>;
  readonly rooms: Pick<RoomStore, 'routing'>;
  readonly machines: Pick<MachineStore, 'machineOf' | 'ofBot' | 'get'>;
  readonly teamFor: (threadId: string) => ModelTeam | null;
}

interface Answers {
  readonly engine: string;
  readonly model: string | undefined;
  readonly machine: Machine | null;
}

/** Whether anyone who works in the chat, a backup too, takes files and commands from Majarra. */
export function workspaceNeeded(deps: ChatEnginesDeps): (threadId: string) => boolean {
  const enginesOf = godEngines({ threads: deps.threads, bots: deps.bots, teamFor: deps.teamFor, fallback: PLAIN_ENGINE });
  return (threadId) => {
    const room = deps.rooms.routing(threadId);
    const engines = room ? room.members.map((m) => m.engine ?? PLAIN_ENGINE) : enginesOf({ kind: 'chat', threadId });
    return engines.some((engine) => isApiEngine(engine));
  };
}

/** Who answers in a chat, or in a new one with this bot. A room goes by its lead, a team by its first role. */
function whoAnswers(deps: ChatEnginesDeps, { threadId, botId }: IpcRequest<'engine.abilities'>): Answers {
  if (threadId === null) {
    const bot = botId === null ? null : deps.bots.get(botId);
    const machineId = botId === null ? null : deps.machines.ofBot(botId);
    return { engine: bot?.engine ?? PLAIN_ENGINE, model: bot?.model ?? undefined, machine: machineId === null ? null : (deps.machines.get(machineId) ?? null) };
  }
  const machine = deps.machines.machineOf(threadId);
  const room = deps.rooms.routing(threadId);
  const member = room?.members.find((m) => m.botId === room.leadBotId) ?? room?.members[0];
  if (member) return { engine: member.engine ?? PLAIN_ENGINE, model: member.model, machine };
  const role = deps.teamFor(threadId)?.roles[0];
  if (role) return { engine: role.engine, model: role.model ?? undefined, machine };
  const own = deps.threads.choice(threadId);
  const bot = deps.bots.threadConfig(threadId);
  const engine = own?.engine ?? bot?.engine ?? PLAIN_ENGINE;
  return { engine, model: own?.model ?? (own?.engine === undefined || own.engine === bot?.engine ? bot?.model : undefined), machine };
}

export interface AbilitiesDeps extends ChatEnginesDeps {
  readonly workspace: Pick<ChatWorkspace, 'can'>;
  /** The model picked in Settings for a provider on an API key. */
  readonly modelOf: (engine: string) => string | undefined;
  /** Whether pictures can be made: a provider is picked and its key is there. */
  readonly makesPictures: () => Promise<boolean>;
}

/**
 * What the model of a chat can do. A vendor's tool brings its own files and commands. Majarra's own
 * tools reach Claude Code on this PC and the models on an API key wherever the chat works.
 */
export function createAbilities(deps: AbilitiesDeps): (ask: IpcRequest<'engine.abilities'>) => Promise<ModelToolsResponses['engine.abilities']> {
  return async (ask) => {
    const { engine, model, machine } = whoAnswers(deps, ask);
    const api = isApiEngine(engine);
    const works = runsPrograms(machine);
    const reached = api ? works : engine === 'claude' && machine === null;
    const own = { files: works, commands: works };
    const files = machine === null || machine.kind === 'wsl';
    const { files: canFiles, commands } = !api ? own : ask.threadId === null ? { files, commands: works } : deps.workspace.can(ask.threadId);
    return {
      files: canFiles,
      commands,
      pictures: pictureSupport(engine, model ?? (api ? deps.modelOf(engine) : undefined)),
      research: reached,
      makePictures: reached && machine === null && (await deps.makesPictures()),
    };
  };
}
