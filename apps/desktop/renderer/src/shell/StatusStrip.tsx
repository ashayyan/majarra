import type { MajarraBridge } from '../bridge';
import { GodModeBar } from '../godmode/GodModeBar';
import { PcBar } from '../pc/PcBar';
import { RecordingBar } from '../skills/RecordingBar';

/**
 * What acts on the whole PC right now, over the whole window: God mode, a bot at the controls, a
 * recording. Each says what it is, with its own stop, and nothing in the app covers them or puts
 * them out of reach. Empty, and so not there, the rest of the time.
 */
export function StatusStrip({ bridge, onDraft }: { bridge: MajarraBridge | null; onDraft: () => void }) {
  return (
    <div className="status-strip">
      <GodModeBar bridge={bridge} />
      <PcBar bridge={bridge} />
      <RecordingBar bridge={bridge} onDraft={onDraft} />
    </div>
  );
}
