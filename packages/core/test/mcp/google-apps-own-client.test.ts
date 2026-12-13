/**
 * P6-B3: Google Calendar and Google Drive through the person's own Google client, the same way as
 * Gmail (P6-B5). Each app is its own sign-in with its own narrowest scopes, at Google's own MCP
 * address for apps that answer no form questions. Nothing here calls Google: the token endpoint is
 * a fake fetch, and the "browser" calls the loopback listener.
 */
import { describe, expect, it } from 'vitest';
import {
  GMAIL_CONNECTION_NAME,
  GMAIL_MCP_URL,
  GMAIL_SCOPES,
  GOOGLE_AUTH_SERVER,
  GOOGLE_CALENDAR_CONNECTION_NAME,
  GOOGLE_CALENDAR_MCP_URL,
  GOOGLE_CALENDAR_SCOPES,
  GOOGLE_DRIVE_CONNECTION_NAME,
  GOOGLE_DRIVE_MCP_URL,
  GOOGLE_DRIVE_SCOPES,
  GOOGLE_OWN_APPS,
  buildGoogleAuthorizationUrl,
  googleAppFor,
  signInWithOwnGoogleClient,
} from '../../src/mcp/google/gmail-own-client.js';
import { McpError } from '../../src/mcp/client/mcp-errors.js';
import { appSlug } from '../../src/mcp/connector-tools.js';
import { classifyConnectorTool } from '../../src/policy/connector-policy.js';

// Built at run time so no secret-shaped text sits in the source (secret scanners).
const CLIENT_ID = ['123456789012', 'abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com'].join('-');
const CLIENT_SECRET = ['GOCSPX', 'NotARealSecretAtAll0123456'].join('-');
const G = 'https://www.googleapis.com/auth/';
const EVENTS = `${G}calendar.events`;
const CAL_LIST = `${G}calendar.calendarlist.readonly`;
const DRIVE_READ = `${G}drive.readonly`;
const DRIVE_FILE = `${G}drive.file`;

describe('the Calendar and Drive connectors are fixed', () => {
  it('use Google’s own MCP servers, at the address for apps without form questions', () => {
    expect(GOOGLE_CALENDAR_MCP_URL).toBe('https://calendarmcp.googleapis.com/mcp/v1self');
    expect(GOOGLE_DRIVE_MCP_URL).toBe('https://drivemcp.googleapis.com/mcp/v1self');
    expect(GOOGLE_CALENDAR_CONNECTION_NAME).toBe('Google Calendar');
    expect(GOOGLE_DRIVE_CONNECTION_NAME).toBe('Google Drive');
  });

  it('Calendar asks only to read and write events and to see the list of calendars', () => {
    expect([...GOOGLE_CALENDAR_SCOPES]).toEqual([EVENTS, CAL_LIST]);
    // Never the whole calendar (sharing, settings, deleting calendars).
    expect(GOOGLE_CALENDAR_SCOPES).not.toContain(`${G}calendar`);
  });

  it('Drive asks only to read files and to keep files Majarra made: never full Drive', () => {
    expect([...GOOGLE_DRIVE_SCOPES]).toEqual([DRIVE_READ, DRIVE_FILE]);
    expect(GOOGLE_DRIVE_SCOPES).not.toContain(`${G}drive`);
  });

  it('each app has its own address, name and scopes, and an address names its app', () => {
    expect(GOOGLE_OWN_APPS.gmail).toMatchObject({ url: GMAIL_MCP_URL, name: GMAIL_CONNECTION_NAME, scopes: GMAIL_SCOPES });
    expect(GOOGLE_OWN_APPS.calendar).toMatchObject({ url: GOOGLE_CALENDAR_MCP_URL, name: GOOGLE_CALENDAR_CONNECTION_NAME, scopes: GOOGLE_CALENDAR_SCOPES });
    expect(GOOGLE_OWN_APPS.drive).toMatchObject({ url: GOOGLE_DRIVE_MCP_URL, name: GOOGLE_DRIVE_CONNECTION_NAME, scopes: GOOGLE_DRIVE_SCOPES });
    expect(googleAppFor(GMAIL_MCP_URL)).toBe('gmail');
    expect(googleAppFor(GOOGLE_CALENDAR_MCP_URL)).toBe('calendar');
    expect(googleAppFor(GOOGLE_DRIVE_MCP_URL)).toBe('drive');
    expect(googleAppFor('https://calendarmcp.googleapis.com/mcp/v1')).toBeNull();
    expect(googleAppFor('https://evil.example/mcp')).toBeNull();
  });

  it('the bots see the tools as googlecalendar__* and googledrive__*, which the calendar readers find', () => {
    expect(appSlug(GOOGLE_CALENDAR_CONNECTION_NAME, GOOGLE_CALENDAR_MCP_URL)).toBe('googlecalendar');
    expect(appSlug(GOOGLE_DRIVE_CONNECTION_NAME, GOOGLE_DRIVE_MCP_URL)).toBe('googledrive');
  });
});

describe('what the Calendar and Drive tools do, for the approval policy', () => {
  it('reads run; creating, changing, answering and deleting ask', () => {
    // Google's tool lists for the v1self addresses (developers.google.com, MCP reference).
    const calendar = { list_events: 'read', get_event: 'read', list_calendars: 'read', search_events: 'read', create_event: 'write', update_event: 'write', respond_to_event: 'send', delete_event: 'destructive' };
    const drive = {
      search_files: 'read',
      read_file_content: 'read',
      download_file_content: 'read',
      get_file_metadata: 'read',
      get_file_permissions: 'read',
      get_shared_drive_metadata: 'read',
      list_file_revisions: 'read',
      list_recent_files: 'read',
      create_file: 'write',
      copy_file: 'write',
      update_file: 'write',
      trash_file: 'destructive',
      share_file: 'send',
    };
    for (const [tool, kind] of Object.entries({ ...calendar, ...drive })) expect(classifyConnectorTool(tool), tool).toBe(kind);
    // No verb we know: it asks (a read we cannot show is not one).
    expect(classifyConnectorTool('suggest_time')).toBe('unknown');
    expect(classifyConnectorTool('request_access')).toBe('unknown');
  });
});

describe('buildGoogleAuthorizationUrl for one app', () => {
  it('asks for that app’s scopes only', () => {
    const url = new URL(
      buildGoogleAuthorizationUrl({ clientId: CLIENT_ID, redirectUri: 'http://127.0.0.1:5555/callback', challenge: 'c', state: 's', scopes: GOOGLE_CALENDAR_SCOPES }),
    );
    expect(url.searchParams.get('scope')).toBe(`${EVENTS} ${CAL_LIST}`);
    expect(url.searchParams.has('include_granted_scopes')).toBe(false);
  });
});

function tokenEndpoint(scope: string) {
  const calls: URLSearchParams[] = [];
  const fetchFake = (async (_url: string, init: RequestInit) => {
    calls.push(new URLSearchParams(String(init.body)));
    return new Response(JSON.stringify({ access_token: 'ya29-x', token_type: 'Bearer', expires_in: 3599, refresh_token: 'r-x', scope }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  return { calls, fetchFake };
}

function browser() {
  const opened: string[] = [];
  const open = async (raw: string) => {
    opened.push(raw);
    const url = new URL(raw);
    const back = new URL(url.searchParams.get('redirect_uri') as string);
    back.searchParams.set('state', url.searchParams.get('state') as string);
    back.searchParams.set('code', 'the-code');
    await fetch(back);
  };
  return { opened, open };
}

describe('signInWithOwnGoogleClient for Calendar and Drive', () => {
  it('signs in to Calendar with Calendar’s scopes and keeps the Calendar server', async () => {
    const token = tokenEndpoint(`${EVENTS} ${CAL_LIST}`);
    const b = browser();
    const result = await signInWithOwnGoogleClient({ app: 'calendar', clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, openBrowser: b.open }, { fetch: token.fetchFake });
    expect(new URL(b.opened[0] as string).searchParams.get('scope')).toBe(`${EVENTS} ${CAL_LIST}`);
    expect(result.discovery).toEqual({ resource: GOOGLE_CALENDAR_MCP_URL, authServer: GOOGLE_AUTH_SERVER, scopes: GOOGLE_CALENDAR_SCOPES });
    expect(token.calls[0]?.has('resource')).toBe(false);
  });

  it('refuses a Calendar sign-in without events', async () => {
    const token = tokenEndpoint(CAL_LIST);
    const b = browser();
    const failed = await signInWithOwnGoogleClient({ app: 'calendar', clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, openBrowser: b.open }, { fetch: token.fetchFake }).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(McpError);
    expect((failed as McpError).code).toBe('AUTH_REQUIRED');
  });

  it('signs in to Drive with Drive’s scopes; keeps a sign-in with either one, refuses one with neither', async () => {
    for (const scope of [`${DRIVE_READ} ${DRIVE_FILE}`, DRIVE_READ, DRIVE_FILE]) {
      const token = tokenEndpoint(scope);
      const b = browser();
      const result = await signInWithOwnGoogleClient({ app: 'drive', clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, openBrowser: b.open }, { fetch: token.fetchFake });
      expect(new URL(b.opened[0] as string).searchParams.get('scope')).toBe(`${DRIVE_READ} ${DRIVE_FILE}`);
      expect(result.discovery.resource).toBe(GOOGLE_DRIVE_MCP_URL);
    }
    const token = tokenEndpoint('openid');
    const b = browser();
    const failed = await signInWithOwnGoogleClient({ app: 'drive', clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, openBrowser: b.open }, { fetch: token.fetchFake }).catch((e: unknown) => e);
    expect((failed as McpError).code).toBe('AUTH_REQUIRED');
  });

  it('without an app, signs in to Gmail as before', async () => {
    const token = tokenEndpoint(GMAIL_SCOPES.join(' '));
    const b = browser();
    const result = await signInWithOwnGoogleClient({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, openBrowser: b.open }, { fetch: token.fetchFake });
    expect(result.discovery.resource).toBe(GMAIL_MCP_URL);
  });
});
