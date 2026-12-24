import { API_ENGINE_IDS, type ApiEngineId, type BotEngineChoice } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { engineName } from './engineNames';

export const LOCAL_API_ENGINES: readonly ApiEngineId[] = ['ollama', 'lmstudio'];
export const isApiEngine = (e: BotEngineChoice): e is ApiEngineId => (API_ENGINE_IDS as readonly string[]).includes(e);
/** Coding agents that work in their own machine in the cloud, not on this PC (Devin). */
export const CLOUD_AGENTS: readonly BotEngineChoice[] = ['devin'];

/** The engine pickers in four kinds, so 15 engines never sit in one row. */
export const ENGINE_GROUPS: readonly { key: string; label: MessageKey; has: (e: BotEngineChoice) => boolean }[] = [
  { key: 'tools', label: 'botEngineGroupTools', has: (e) => !isApiEngine(e) && !CLOUD_AGENTS.includes(e) },
  { key: 'cloud', label: 'botEngineGroupCloud', has: (e) => CLOUD_AGENTS.includes(e) },
  { key: 'apis', label: 'botEngineGroupApis', has: (e) => isApiEngine(e) && !LOCAL_API_ENGINES.includes(e) },
  { key: 'local', label: 'botEngineGroupLocal', has: (e) => isApiEngine(e) && LOCAL_API_ENGINES.includes(e) },
];

/** The options of an engine select, kind by kind. */
export function EngineOptions({ engines }: { engines: readonly BotEngineChoice[] }) {
  const t = useT();
  return ENGINE_GROUPS.map((group) => {
    const mine = engines.filter(group.has);
    return mine.length === 0 ? null : (
      <optgroup key={group.key} label={t(group.label)}>
        {mine.map((engine) => (
          <option key={engine} value={engine}>
            {engineName(engine)}
          </option>
        ))}
      </optgroup>
    );
  });
}
