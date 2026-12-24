import type { EnginePicture } from './types.js';

/**
 * Pictures on their way to a model: what the person attached and what a tool gave back. They live
 * in memory only. An engine whose model cannot see them says so in the message, so a reply never
 * rests on a picture nobody looked at.
 */

/** The newest pictures one conversation holds. */
export const PICTURES_MAX = 5;
/** Bytes of one picture: under 5 MB as base64. */
export const PICTURE_BYTES_MAX = 3_500_000;
/** What a picture counts for where a conversation's length is limited: about what a model charges for one. */
export const PICTURE_CHARS = 6_000;

/** The format of a picture by the name `imageFormatOf` gives it. */
export const PICTURE_MIME = { PNG: 'image/png', JPEG: 'image/jpeg', GIF: 'image/gif', WebP: 'image/webp' } as const;

/**
 * Whether a model sees pictures. `try`: it depends on the model behind the server, or on what the
 * agent says when it starts, so a picture is sent and the answer tells.
 */
export type PictureSupport = 'yes' | 'no' | 'try';

const SEES: Readonly<Record<string, PictureSupport>> = {
  claude: 'yes',
  codex: 'yes',
  anthropic: 'yes',
  openai: 'yes',
  gemini: 'yes',
  xai: 'yes',
  deepseek: 'no',
  mistral: 'try',
  groq: 'try',
  openrouter: 'try',
  ollama: 'try',
  lmstudio: 'try',
  copilot: 'try',
  opencode: 'try',
  antigravity: 'try',
  grok: 'try',
  cursor: 'try',
  devin: 'no',
};

/** Models of a provider that sees pictures which take words only. */
const WORDS_ONLY = /^(?:gpt-3\.5|o1-mini|o3-mini|grok-code)/;

export function pictureSupport(engine: string, model: string | undefined): PictureSupport {
  const support = Object.hasOwn(SEES, engine) ? (SEES[engine] ?? 'no') : 'no';
  return support === 'yes' && model !== undefined && WORDS_ONLY.test(model) ? 'no' : support;
}

export const pictureBase64 = (picture: EnginePicture): string => Buffer.from(picture.data).toString('base64');

export const pictureUrl = (picture: EnginePicture): string => `data:${picture.mimeType};base64,${pictureBase64(picture)}`;

/** A picture as Anthropic's API takes it, and Claude Code on its stdin. */
export const pictureBlock = (picture: EnginePicture): Record<string, unknown> => ({
  type: 'image',
  source: { type: 'base64', media_type: picture.mimeType, data: pictureBase64(picture) },
});

/** The message for a model that cannot see the pictures that came with it. */
export function withoutPictures(text: string, pictures: readonly EnginePicture[]): string {
  const notes = pictures.map(
    (p) => `[The picture ${p.name} could not be shown to this model: only its name and details reached you. Ask what it shows if that matters.]`,
  );
  return [text, ...notes].join('\n\n');
}
