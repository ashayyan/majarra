import type { MajarraBridge } from '../bridge';
import { stopPc } from '../pc/api';
import { stopGodMode } from './api';
import { showGodView, showPcView } from './watch';

/** "Stop God mode", wherever it stands: every session ends and no bot keeps control of this PC. False: it did not work. */
export async function stopAllGod(bridge: MajarraBridge): Promise<boolean> {
  const off = await stopGodMode(bridge);
  // After God mode: while it is on, main gives the bots it covers their control back.
  const free = await stopPc(bridge);
  if (free.ok) showPcView(bridge, free.value);
  if (off.ok) showGodView(bridge, off.value);
  return off.ok;
}
