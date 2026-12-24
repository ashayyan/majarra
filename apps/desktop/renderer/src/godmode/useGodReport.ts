import type { MajarraBridge } from '../bridge';

/** The God mode session whose report belongs in this chat's Plan tab, by id; null where there is none. */
export const useGodReport: (bridge: MajarraBridge | null, threadId: string | null) => string | null = () => null;
