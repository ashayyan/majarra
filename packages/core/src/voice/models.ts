import type { VoiceModelId } from '@majarra/shared';

/**
 * P12-B3: the speech models Majarra can download, and how to check them. Nothing here is
 * bundled with the installer: a model is downloaded only after the person says yes in Settings,
 * and each file must match its pinned size and SHA-256 before it is used.
 *
 * Why these three (docs/trials/T12-voice.md has the comparison and sources):
 * - Whisper large-v3-turbo detects the language itself, so speech that mixes Arabic and English
 *   works, and it is far better on Arabic than Whisper small (about 40 against 55 average word
 *   error rate over six Arabic test sets).
 * - Cohere Transcribe has the lowest Arabic error rate of the open models (about 31 on the same
 *   sets) under Apache-2.0, but it is about 2.7 GB and must be told the language.
 * - Whisper small is the light choice for slow PCs.
 *
 * The files come from the sherpa-onnx project's Hugging Face mirrors of its exported models.
 * `bytes` and `sha256` stay null until someone with access to those files runs
 * `scripts/voice/pin-models.mjs` and checks the result in; until then the model shows as not
 * available and the mic stays hidden. The file names are sherpa-onnx's usual ones and are
 * confirmed by that same script (a wrong name fails with 404).
 */

export type VoiceModelKind = 'whisper' | 'cohere';

/** What sherpa-onnx is given each file as. */
export type VoiceFileRole = 'encoder' | 'decoder' | 'tokens' | 'data';

export interface VoiceModelFile {
  readonly role: VoiceFileRole;
  /** File name on disk; the encoder finds its `.data` file next to it by this name. */
  readonly name: string;
  readonly url: string;
  /** Exact size in bytes, pinned. */
  readonly bytes: number | null;
  /** Lower-case hex SHA-256, pinned. */
  readonly sha256: string | null;
}

export interface VoiceModel {
  readonly id: VoiceModelId;
  readonly kind: VoiceModelKind;
  /** Shown before the download while the exact sizes are not pinned. */
  readonly approxBytes: number;
  readonly needsLanguage: boolean;
  /** Licence of the weights, for THIRD_PARTY_NOTICES.md. */
  readonly licence: string;
  readonly files: readonly VoiceModelFile[];
}

const HF = 'https://huggingface.co';

/**
 * Exact size and SHA-256 of each file, keyed `repo/name`, as printed by
 * `scripts/voice/pin-models.mjs`. Empty until that script has been run where Hugging Face can be
 * reached; a model with any file missing here is shown as not available.
 */
export const VOICE_PINS: Readonly<Record<string, { readonly bytes: number; readonly sha256: string }>> = Object.freeze({});

function file(role: VoiceFileRole, repo: string, name: string): VoiceModelFile {
  const pin = Object.hasOwn(VOICE_PINS, `${repo}/${name}`) ? VOICE_PINS[`${repo}/${name}`] : undefined;
  return { role, name, url: `${HF}/${repo}/resolve/main/${name}`, bytes: pin?.bytes ?? null, sha256: pin?.sha256 ?? null };
}

const GB = 1_000_000_000;

export const VOICE_MODELS: readonly VoiceModel[] = Object.freeze([
  {
    id: 'whisper-turbo',
    kind: 'whisper',
    approxBytes: Math.round(1.0 * GB),
    needsLanguage: false,
    licence: 'MIT (OpenAI Whisper weights)',
    files: [
      file('encoder', 'csukuangfj/sherpa-onnx-whisper-turbo', 'turbo-encoder.int8.onnx'),
      file('decoder', 'csukuangfj/sherpa-onnx-whisper-turbo', 'turbo-decoder.int8.onnx'),
      file('tokens', 'csukuangfj/sherpa-onnx-whisper-turbo', 'turbo-tokens.txt'),
    ],
  },
  {
    id: 'cohere-transcribe',
    kind: 'cohere',
    approxBytes: Math.round(2.7 * GB),
    needsLanguage: true,
    licence: 'Apache-2.0 (Cohere Transcribe weights)',
    files: [
      file('encoder', 'csukuangfj/sherpa-onnx-cohere-transcribe-14-lang-int8-2026-04-01', 'encoder.int8.onnx'),
      file('data', 'csukuangfj/sherpa-onnx-cohere-transcribe-14-lang-int8-2026-04-01', 'encoder.int8.onnx.data'),
      file('decoder', 'csukuangfj/sherpa-onnx-cohere-transcribe-14-lang-int8-2026-04-01', 'decoder.int8.onnx'),
      file('tokens', 'csukuangfj/sherpa-onnx-cohere-transcribe-14-lang-int8-2026-04-01', 'tokens.txt'),
    ],
  },
  {
    id: 'whisper-small',
    kind: 'whisper',
    approxBytes: Math.round(0.5 * GB),
    needsLanguage: false,
    licence: 'MIT (OpenAI Whisper weights)',
    files: [
      file('encoder', 'csukuangfj/sherpa-onnx-whisper-small', 'small-encoder.int8.onnx'),
      file('decoder', 'csukuangfj/sherpa-onnx-whisper-small', 'small-decoder.int8.onnx'),
      file('tokens', 'csukuangfj/sherpa-onnx-whisper-small', 'small-tokens.txt'),
    ],
  },
]);

const SHA256 = /^[0-9a-f]{64}$/;

/** Every file has an exact size and a SHA-256: only then can the model be downloaded. */
export function isPinned(model: VoiceModel): boolean {
  return model.files.every((f) => f.bytes !== null && f.bytes > 0 && f.sha256 !== null && SHA256.test(f.sha256));
}

/** The size the download question shows: exact once pinned, the estimate before. */
export function downloadBytes(model: VoiceModel): number {
  return isPinned(model) ? model.files.reduce((sum, f) => sum + (f.bytes ?? 0), 0) : model.approxBytes;
}

export function findVoiceModel(models: readonly VoiceModel[], id: VoiceModelId): VoiceModel | null {
  return models.find((m) => m.id === id) ?? null;
}

/**
 * Hosts a model download may touch: Hugging Face and the storage it redirects downloads to.
 * The pinned hashes are what make a file trusted; the host list only keeps the request from
 * wandering anywhere else.
 */
export function isVoiceDownloadHost(host: string): boolean {
  const h = host.toLowerCase();
  return h === 'huggingface.co' || h.endsWith('.huggingface.co') || h === 'hf.co' || h.endsWith('.hf.co');
}
