import { ONBOARDING_STEPS, type MajarraBridge, type OnboardingState } from '../bridge';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** Same rules as onboardingStateSchema in shared: exactly { done: boolean, step }. */
export function readOnboardingState(raw: unknown): OnboardingState | null {
  if (!isRecord(raw)) return null;
  const keys = Object.keys(raw).sort();
  if (keys.join(',') !== 'done,step' || typeof raw.done !== 'boolean') return null;
  if (!(ONBOARDING_STEPS as readonly unknown[]).includes(raw.step)) return null;
  return { done: raw.done, step: raw.step as OnboardingState['step'] };
}

/**
 * Where the person is in the first-run welcome (settings.getOnboarding, P5-F2). Null when main
 * has no answer (an older preload, an error, a bad shape): the welcome then stays closed, so a
 * broken answer never traps anyone in it. Never throws.
 */
export async function fetchOnboarding(bridge: MajarraBridge): Promise<OnboardingState | null> {
  if (!bridge.channels.includes('settings.getOnboarding')) return null;
  try {
    const answer: unknown = await bridge.invoke('settings.getOnboarding', {});
    return isRecord(answer) && answer.ok === true ? readOnboardingState(answer.data) : null;
  } catch {
    return null;
  }
}

/** Save the state in main. Resolves true when main stored it; never throws. */
export async function saveOnboarding(bridge: MajarraBridge, state: OnboardingState): Promise<boolean> {
  try {
    const answer: unknown = await bridge.invoke('settings.setOnboarding', { done: state.done, step: state.step });
    return isRecord(answer) && answer.ok === true;
  } catch {
    return false;
  }
}
