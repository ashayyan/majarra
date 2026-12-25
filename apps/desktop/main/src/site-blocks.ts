import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { learnSite, siteHost, siteWarningsFor, LEARNED_SITES_MAX, moveIntoNow } from '@majarra/core';
import type { SiteWarning } from '@majarra/shared';

export const SITE_BLOCKS_FILE = 'site-blocks.json';

export interface LearnedSites {
  /** Sites where the bot's browser met a human check, oldest first. */
  list(): readonly string[];
  /** Learn the site of a blocked page's address; false when nothing changed. */
  learn(url: string): boolean;
  /** Warnings for a job's goal (P12-D3). */
  warningsFor(goal: string): SiteWarning[];
}

function readSites(file: string): string[] {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { sites?: unknown };
    if (!Array.isArray(parsed.sites)) return [];
    const hosts: string[] = [];
    for (const raw of parsed.sites) {
      const host = typeof raw === 'string' ? siteHost(raw) : null;
      if (host !== null && !hosts.includes(host)) hosts.push(host);
    }
    return hosts.slice(-LEARNED_SITES_MAX);
  } catch {
    return [];
  }
}

/**
 * Sites learned from blocks (P12-D3), in `dataDir/site-blocks.json`: host names only, never a
 * page's address path or text. A broken file reads as empty.
 */
export function openLearnedSites(dataDir: string): LearnedSites {
  const file = path.join(dataDir, SITE_BLOCKS_FILE);
  let sites = readSites(file);
  return {
    list: () => [...sites],
    learn(url) {
      const next = learnSite(sites, url);
      if (next.length === sites.length && next.every((h, i) => h === sites[i])) return false;
      sites = next;
      try {
        mkdirSync(dataDir, { recursive: true });
        const tmp = `${file}.tmp`;
        writeFileSync(tmp, `${JSON.stringify({ sites })}\n`);
        moveIntoNow(tmp, file);
      } catch {
        // Kept for this session; the next block tries the file again.
      }
      return true;
    },
    warningsFor: (goal) => siteWarningsFor(goal, sites),
  };
}
