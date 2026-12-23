import type { Migration } from './migrations.js';

/**
 * English only (owner, 2026-12-24): the tones `fusha` and `khaleeji` are gone, so a bot that had
 * one takes the default tone (null). `brief` stays. `down` changes nothing: which bots had an old
 * tone is not kept, and null is a tone every version reads.
 */
const up = `UPDATE bot SET tone = NULL WHERE tone IN ('fusha', 'khaleeji');`;

export const SCHEMA_V58: Migration = { version: 58, name: 'bot-tones', up, down: '' };
