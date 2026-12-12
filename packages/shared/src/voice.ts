import { z } from 'zod';

/**
 * P12-B3: hold-to-talk voice input, transcribed on the PC. Audio never leaves it: the renderer
 * records only while the button is held, main turns the samples into text with a local model,
 * and the text goes into the text box for the person to send.
 */

/**
 * The models Settings offers, best first for Arabic and English (see docs/trials/T12-voice.md):
 * - whisper-turbo: Whisper large-v3-turbo, int8. Detects the language itself, so mixed Arabic
 *   and English works. The default.
 * - cohere-transcribe: Cohere Transcribe (14 languages), int8. The lowest Arabic error rate of
 *   the open models, but about 2.7 GB and told which language to expect.
 * - whisper-small: Whisper small, int8. Lighter, for slow PCs; weak on Arabic.
 */
export const VOICE_MODEL_IDS = Object.freeze(['whisper-turbo', 'cohere-transcribe', 'whisper-small'] as const);
export const voiceModelIdSchema = z.enum(VOICE_MODEL_IDS);
export type VoiceModelId = z.output<typeof voiceModelIdSchema>;

/** The language a model that needs one is told to expect. Whisper models detect it themselves. */
export const VOICE_LANGUAGES = Object.freeze(['ar', 'en'] as const);
export const voiceLanguageSchema = z.enum(VOICE_LANGUAGES);
export type VoiceLanguage = z.output<typeof voiceLanguageSchema>;

/** Samples are mono 32-bit floats at this rate; the renderer records at it. */
export const VOICE_SAMPLE_RATE = 16_000;
/** Longest hold the app accepts. Whisper reads 30 seconds at a time; the button stops itself there. */
export const VOICE_MAX_SECONDS = 30;
export const VOICE_MAX_SAMPLES = VOICE_SAMPLE_RATE * VOICE_MAX_SECONDS;
/** Shorter than a tenth of a second is a slip of the finger, not speech. */
export const VOICE_MIN_SAMPLES = VOICE_SAMPLE_RATE / 10;
/** Longest transcript returned; 30 seconds of speech is far shorter. */
export const VOICE_TEXT_MAX = 4000;

export const voiceSettingSchema = z.strictObject({
  on: z.boolean(),
  model: voiceModelIdSchema,
  language: voiceLanguageSchema,
});
export type VoiceSetting = z.output<typeof voiceSettingSchema>;

const bytes = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

/** One model as Settings shows it. */
export const voiceModelViewSchema = z.strictObject({
  id: voiceModelIdSchema,
  /** Download size, for the question asked before downloading. */
  bytes,
  /** False until the release pins each file's SHA-256: such a model cannot be downloaded yet. */
  available: z.boolean(),
  /** Downloaded and checked against its pinned hashes. */
  installed: z.boolean(),
  /** Uses the language setting instead of detecting the language. */
  needsLanguage: z.boolean(),
});
export type VoiceModelView = z.output<typeof voiceModelViewSchema>;

export const VOICE_DOWNLOAD_STATES = Object.freeze(['running', 'failed'] as const);
export const VOICE_DOWNLOAD_ERRORS = Object.freeze(['network', 'checksum', 'disk', 'unavailable'] as const);

export const voiceDownloadSchema = z.strictObject({
  model: voiceModelIdSchema,
  state: z.enum(VOICE_DOWNLOAD_STATES),
  receivedBytes: bytes,
  totalBytes: bytes,
  /** Why a failed download stopped. */
  error: z.enum(VOICE_DOWNLOAD_ERRORS).nullable(),
});
export type VoiceDownload = z.output<typeof voiceDownloadSchema>;

/**
 * Every voice.* answer except voice.transcribe. `ready` is what the mic button goes by: voice is
 * on, the speech engine loaded on this PC and the chosen model is installed.
 */
export const voiceStatusSchema = z.strictObject({
  setting: voiceSettingSchema,
  /** False where the speech engine is not shipped for this PC or failed to load. */
  engine: z.boolean(),
  models: z.array(voiceModelViewSchema).max(VOICE_MODEL_IDS.length),
  download: voiceDownloadSchema.nullable(),
  ready: z.boolean(),
});
export type VoiceStatus = z.output<typeof voiceStatusSchema>;

/** voice.transcribe's payload: one hold's samples, structured-cloned from the renderer. */
export const voiceSamplesSchema = z
  .instanceof(Float32Array)
  .refine((pcm) => pcm.length >= VOICE_MIN_SAMPLES && pcm.length <= VOICE_MAX_SAMPLES, {
    message: 'Between a tenth of a second and 30 seconds of samples',
  });

export const voiceTranscriptSchema = z.strictObject({ text: z.string().max(VOICE_TEXT_MAX) });
export type VoiceTranscript = z.output<typeof voiceTranscriptSchema>;

/** Codes a voice.* refusal carries. */
export const VOICE_ERROR_CODES = Object.freeze([
  /** Voice is off, the engine is missing or the chosen model is not downloaded. */
  'VOICE_NOT_READY',
  /** The model's files are not pinned yet, so it cannot be downloaded. */
  'VOICE_NOT_AVAILABLE',
  /** A download is already running, or the model is being downloaded. */
  'VOICE_BUSY',
  /** The engine could not turn the samples into text. */
  'VOICE_FAILED',
] as const);
export type VoiceErrorCode = (typeof VOICE_ERROR_CODES)[number];

export const voiceRequestSchemas = {
  'voice.status': z.strictObject({}),
  'voice.set': voiceSettingSchema,
  /** Starts the download of a model; voice.status shows its progress. */
  'voice.download': z.strictObject({ model: voiceModelIdSchema }),
  'voice.cancelDownload': z.strictObject({}),
  /** Deletes a downloaded model's files. */
  'voice.remove': z.strictObject({ model: voiceModelIdSchema }),
  'voice.transcribe': z.strictObject({ pcm: voiceSamplesSchema }),
} as const;

export const voiceResponseSchemas = {
  'voice.status': voiceStatusSchema,
  'voice.set': voiceStatusSchema,
  'voice.download': voiceStatusSchema,
  'voice.cancelDownload': voiceStatusSchema,
  'voice.remove': voiceStatusSchema,
  'voice.transcribe': voiceTranscriptSchema,
} as const;

export type VoiceChannel = keyof typeof voiceRequestSchemas;
