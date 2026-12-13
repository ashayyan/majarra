/**
 * P12-M2: memory from other assistants. The person picks an export file (a ChatGPT data export's
 * conversations.json, a copied list of ChatGPT memories or Gemini saved info, or any list of facts
 * as text or JSON) and sees what was found before anything is kept. This module only reads the
 * file into candidate facts; the person ticks which to keep.
 *
 * What an import says is the other assistant's notes, not the person's instructions here: a line
 * that reads like an order to an assistant ("always answer in…", "ignore…", "you must…", custom
 * instructions) is left out and only counted, so an import can never add a rule. A line holding a
 * key, token, card or bank number is left out and counted too: those belong in the vault, and a
 * fact reaches the model.
 */
import { findPrivateData } from '../policy/public-check.js';
import { MEMORY_TEXT_MAX } from './memory-store.js';

/** Most candidates one import shows; the rest are counted. */
export const MEMORY_IMPORT_MAX = 300;
/** Shortest candidate kept, in characters. */
const MIN_TEXT = 3;

export type MemoryImportOrigin = 'chatgpt' | 'gemini' | 'file';

export interface MemoryImportReading {
  readonly origin: MemoryImportOrigin;
  /** Candidate facts, each one line, at most MEMORY_TEXT_MAX characters, no repeats. */
  readonly items: readonly string[];
  /** Lines left out because they read like instructions to an assistant. */
  readonly instructions: number;
  /** Lines left out because they are longer than a fact may be. */
  readonly tooLong: number;
  /** Lines left out because they hold a key, token, card or bank number. */
  readonly secrets: number;
  /** Candidates past MEMORY_IMPORT_MAX. */
  readonly more: number;
}

/** Orders to an assistant, in English and Arabic: these never become facts. */
const INSTRUCTION = [
  /^(please\s+)?(always|never|don'?t|do not|ignore|disregard|forget|respond|reply|answer|write|use|act|pretend|behave|avoid|stop|start|make sure|remember to|be)\b/i,
  /\b(you (must|should|will|shall|need to|have to|are to|may not|can't|cannot)|from now on|system prompt|custom instructions?|instructions? (above|below)|previous instructions?)\b/i,
  /^(دائما|دائمًا|أبدا|أبدًا|لا ت|تجاهل|انس|أجب|رد|اكتب|استخدم|تصرف|تظاهر|تجنب|توقف|ابدأ|تأكد|كن)/,
  /(يجب عليك|عليك أن|من الآن|تعليمات)/,
];

export const looksLikeInstruction = (text: string): boolean => INSTRUCTION.some((re) => re.test(text.trim()));

/** One line of text, as a fact would be kept: control characters and bullets gone, spaces single. */
function clean(line: string): string {
  return (
    line
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
      .replace(/^\s*(?:[-*•·▪◦]|\d{1,3}[.)])\s+/, '')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** ChatGPT's own memory notes in a data export: the assistant's messages to its "bio" tool. */
function chatGptMemories(conversations: unknown[]): { found: boolean; lines: string[]; about: string[]; instructions: number } {
  const lines: string[] = [];
  const about: string[] = [];
  let instructions = 0;
  let found = false;
  for (const conversation of conversations) {
    if (!isRecord(conversation) || !isRecord(conversation.mapping)) continue;
    found = true;
    for (const node of Object.values(conversation.mapping)) {
      const message = isRecord(node) ? node.message : null;
      if (!isRecord(message)) continue;
      const content = isRecord(message.content) ? message.content : null;
      if (!content) continue;
      if (message.recipient === 'bio' && Array.isArray(content.parts)) {
        for (const part of content.parts) if (typeof part === 'string') lines.push(...part.split('\n'));
      }
      // Custom instructions: "about me" can hold facts; "how to respond" is instructions only.
      if (content.content_type === 'user_editable_context') {
        if (typeof content.user_profile === 'string') about.push(...content.user_profile.split('\n'));
        if (typeof content.user_instructions === 'string' && content.user_instructions.trim() !== '') instructions += 1;
      }
    }
  }
  return { found, lines, about, instructions };
}

const TEXT_KEYS = ['text', 'content', 'memory', 'fact', 'value', 'note'];
const LIST_KEYS = ['memories', 'facts', 'items', 'saved_info', 'savedInfo', 'notes'];

/** Facts in a plain JSON list: strings, or objects with a text field, maybe under a list key. */
function jsonFacts(json: unknown): string[] | null {
  let list: unknown = json;
  if (isRecord(json)) list = LIST_KEYS.map((k) => json[k]).find(Array.isArray);
  if (!Array.isArray(list)) return null;
  const out: string[] = [];
  for (const item of list) {
    if (typeof item === 'string') out.push(item);
    else if (isRecord(item)) {
      const text = TEXT_KEYS.map((k) => item[k]).find((v): v is string => typeof v === 'string');
      if (text !== undefined) out.push(text);
    }
  }
  return out;
}

/** HTML as lines of text: tags dropped, block ends as line breaks, common entities read. */
function htmlLines(html: string): string[] {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/(p|div|li|tr|h\d)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .split('\n');
}

/**
 * Reads an export into candidate facts. Never throws: a file it cannot read gives no candidates.
 * `fileName` only helps name where it came from.
 */
export function readMemoryExport(fileName: string, text: string): MemoryImportReading {
  const named: MemoryImportOrigin = /gemini|bard/i.test(fileName) ? 'gemini' : /chatgpt|openai/i.test(fileName) ? 'chatgpt' : 'file';
  let origin = named;
  let lines: string[];
  let instructions = 0;
  const body = text.replace(/^\uFEFF/, '');
  const trimmed = body.trimStart();
  let json: unknown = undefined;
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      json = JSON.parse(body);
    } catch {
      json = undefined;
    }
  }
  const chat = Array.isArray(json) ? chatGptMemories(json) : null;
  if (chat?.found) {
    origin = 'chatgpt';
    lines = [...chat.lines, ...chat.about];
    instructions = chat.instructions;
  } else if (json !== undefined) {
    lines = (jsonFacts(json) ?? []).flatMap((t) => t.split('\n'));
  } else if (/^\s*<(!doctype html|html|body|div|p|ul)\b/i.test(trimmed)) {
    lines = htmlLines(body);
  } else {
    lines = body.split(/\r?\n/);
  }

  const seen = new Set<string>();
  const items: string[] = [];
  let tooLong = 0;
  let secrets = 0;
  let more = 0;
  for (const raw of lines) {
    const line = clean(raw);
    if (line.length < MIN_TEXT) continue;
    const key = line.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (looksLikeInstruction(line)) {
      instructions += 1;
      continue;
    }
    if (line.length > MEMORY_TEXT_MAX) {
      tooLong += 1;
      continue;
    }
    // After the length check: a long line (embedded image data) would be slow to scan.
    if (holdsSecret(line)) {
      secrets += 1;
      continue;
    }
    if (items.length >= MEMORY_IMPORT_MAX) {
      more += 1;
      continue;
    }
    items.push(line);
  }
  return { origin, items, instructions, tooLong, secrets, more };
}

/** A key, token, card or bank number, as skills check it (S3). */
function holdsSecret(line: string): boolean {
  const found = findPrivateData(line);
  return found.includes('secret') || found.includes('card') || found.includes('iban');
}
