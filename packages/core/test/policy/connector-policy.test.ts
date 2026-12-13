/**
 * P6-B4: connector tools judged by what they do. Reads go ahead under just_do_it (also on a
 * tainted thread); writes, sends, destructive and unknown tools ask at every level. A server's
 * hints only ever make a tool ask more, unless the server is a tested connector.
 */
import { describe, expect, it } from 'vitest';
import { classifyConnectorTool, connectorTool, toolWords, type ConnectorKind } from '../../src/policy/connector-policy.js';
import { decideApproval, riskFor } from '../../src/policy/approval-policy.js';

const WS = '/home/u/majarra/workspace';

describe('connectorTool', () => {
  it('splits mcp__<server>__<tool>', () => {
    expect(connectorTool('mcp__gmail__send_message')).toEqual({ server: 'gmail', name: 'send_message' });
    expect(connectorTool('mcp__claude_ai_Gmail__search_threads')).toEqual({
      server: 'claude_ai_Gmail',
      name: 'search_threads',
    });
    expect(connectorTool('mcp__notion__notion-create-pages')).toEqual({ server: 'notion', name: 'notion-create-pages' });
  });

  it('splits a connected app’s tool on Majarra’s bridge into the app and the tool (P11-B3)', () => {
    expect(connectorTool('mcp__majarra__notion__notion-search')).toEqual({ server: 'majarra/notion', name: 'notion-search' });
    expect(connectorTool('mcp__majarra__gmail2__send_message')).toEqual({ server: 'majarra/gmail2', name: 'send_message' });
    // Majarra's own bridge tools, with no app part, stay as they are.
    expect(connectorTool('mcp__majarra__ask_user')).toEqual({ server: 'majarra', name: 'ask_user' });
  });

  it('is null for any other tool', () => {
    for (const tool of ['Bash', 'Read', 'mcp__', 'mcp____x', 'mcp__server', 'mcp__server__', 'xmcp__a__b']) {
      expect(connectorTool(tool), tool).toBeNull();
    }
  });
});

describe('toolWords', () => {
  it('splits snake, kebab, dotted and camel case', () => {
    expect(toolWords('gmail_send_message')).toEqual(['gmail', 'send', 'message']);
    expect(toolWords('notion-search')).toEqual(['notion', 'search']);
    expect(toolWords('createPullRequest')).toEqual(['create', 'pull', 'request']);
    expect(toolWords('getHTMLPage')).toEqual(['get', 'html', 'page']);
    expect(toolWords('files.list v2')).toEqual(['files', 'list', 'v2']);
  });
});

describe('classifyConnectorTool', () => {
  const table: Record<ConnectorKind, readonly string[]> = {
    send: ['gmail_send_message', 'slack_post_message', 'reply', 'forwardEmail', 'share_file', 'invite_guest'],
    read: ['notion-search', 'list_messages', 'search_mail', 'getIssue', 'get_email', 'fetch', 'download_file_content'],
    write: ['create_issue', 'update-page', 'pay_invoice', 'createPullRequest', 'book_table', 'buy_domain'],
    destructive: ['delete_file', 'archive_thread', 'revokeToken', 'cancel_event', 'trash_message'],
    unknown: ['do_thing', 'whatever', 'gmail', 'x'],
  };
  for (const [kind, names] of Object.entries(table) as [ConnectorKind, readonly string[]][]) {
    for (const name of names) {
      it(`${name} is ${kind}`, () => {
        expect(classifyConnectorTool(name)).toBe(kind);
      });
    }
  }

  it('the first verb decides, so a product name or a noun can stand around it', () => {
    expect(classifyConnectorTool('gmail_send_message')).toBe('send');
    expect(classifyConnectorTool('list_deleted_messages')).toBe('read');
    expect(classifyConnectorTool('delete_listing')).toBe('destructive');
  });

  it('an untrusted readOnly hint never makes an unnamed tool a read; a trusted one does', () => {
    expect(classifyConnectorTool('do_thing', { readOnly: true })).toBe('unknown');
    expect(classifyConnectorTool('do_thing', { readOnly: true }, true)).toBe('read');
  });

  it('no hint, trusted or not, makes a write, send or delete a read', () => {
    expect(classifyConnectorTool('create_issue', { readOnly: true }, true)).toBe('write');
    expect(classifyConnectorTool('send_message', { readOnly: true }, true)).toBe('send');
    expect(classifyConnectorTool('delete_file', { readOnly: true, destructive: false }, true)).toBe('destructive');
  });

  it('a hint that only asks more is believed from any server', () => {
    expect(classifyConnectorTool('list_x', { readOnly: false })).toBe('unknown');
    expect(classifyConnectorTool('get_x', { destructive: true })).toBe('destructive');
    expect(classifyConnectorTool('do_thing', { destructive: true })).toBe('destructive');
  });
});

describe('decideApproval for connector tools', () => {
  const ctx = (level: 'ask_always' | 'ask_risky' | 'just_do_it', tainted = false) => ({
    level,
    tainted,
    workspaceDirs: [WS],
  });
  const call = (tool: string, input: unknown = { query: 'from:pat invoice' }) => ({
    tool,
    engineRisk: 'medium' as const,
    input,
  });

  it('on the bridge the tool’s own name decides, never the app’s name (P11-B3)', () => {
    expect(decideApproval(ctx('just_do_it'), call('mcp__majarra__deleter__search_pages')).action).toBe('allow');
    for (const tool of ['mcp__majarra__search__delete_page', 'mcp__majarra__reader__send_message', 'mcp__majarra__list__do_thing']) {
      expect(decideApproval(ctx('just_do_it'), call(tool)).action, tool).toBe('ask');
    }
  });

  it('a read goes ahead under just_do_it, also on a tainted thread', () => {
    for (const tainted of [false, true]) {
      expect(decideApproval(ctx('just_do_it', tainted), call('mcp__gmail__search_threads'))).toEqual({
        action: 'allow',
        risk: 'low',
        floor: null,
      });
    }
  });

  it('a read asks under ask_risky and ask_always', () => {
    expect(decideApproval(ctx('ask_risky'), call('mcp__gmail__search_threads')).action).toBe('ask');
    expect(decideApproval(ctx('ask_always'), call('mcp__gmail__search_threads')).action).toBe('ask');
  });

  it('writes, sends, deletes and unknown tools ask at every level, whatever the engine said', () => {
    for (const tool of [
      'mcp__gmail__send_message',
      'mcp__notion__notion-create-pages',
      'mcp__drive__trash_file',
      'mcp__acme__do_thing',
    ]) {
      const verdict = decideApproval(ctx('just_do_it'), { ...call(tool), engineRisk: 'low' });
      expect(verdict, tool).toMatchObject({ action: 'ask', risk: 'high' });
    }
  });

  it('a read still hits the floor: an unseen input, a credential or a path outside the workspace', () => {
    expect(decideApproval(ctx('just_do_it'), { ...call('mcp__gmail__search_threads'), input: undefined })).toMatchObject({
      action: 'ask',
      floor: 'unknown_input',
    });
    expect(
      decideApproval(ctx('just_do_it'), call('mcp__fs__read_file', { path: '/srv/other/notes.txt' })),
    ).toMatchObject({ action: 'ask', floor: 'outside_workspace' });
    expect(
      decideApproval(ctx('just_do_it'), call('mcp__fs__read_file', { path: '/etc/passwd' })),
    ).toMatchObject({ action: 'ask', floor: 'credential' });
  });

  it('riskFor uses the hints the call carries', () => {
    const base = { tool: 'mcp__acme__do_thing', engineRisk: 'low' as const, input: {} };
    expect(riskFor(base, [WS])).toBe('high');
    expect(riskFor({ ...base, hints: { readOnly: true } }, [WS])).toBe('high');
    expect(riskFor({ ...base, hints: { readOnly: true }, trustHints: true }, [WS])).toBe('low');
  });
});

describe('Gmail’s own MCP server tools (P6-B5)', () => {
  // The tool names Google's Gmail MCP server lists; reads go ahead, drafts and sends ask.
  const kinds: Record<string, ConnectorKind> = {
    search_threads: 'read',
    get_thread: 'read',
    get_message: 'read',
    list_drafts: 'read',
    get_draft: 'read',
    list_labels: 'read',
    list_filters: 'read',
    create_draft: 'write',
    update_draft: 'write',
    send_message: 'send',
    reply: 'send',
    forward: 'send',
    trash_thread: 'destructive',
    trash_message: 'destructive',
  };
  it.each(Object.entries(kinds))('%s is a %s', (tool, kind) => {
    expect(classifyConnectorTool(tool)).toBe(kind);
  });

  it('every Gmail tool that is not a read asks, at every level, also through Majarra’s bridge', () => {
    for (const [tool, kind] of Object.entries(kinds)) {
      const risk = riskFor({ tool: `mcp__majarra__gmail__${tool}`, engineRisk: 'low', input: {} }, [WS]);
      expect(risk, tool).toBe(kind === 'read' ? 'low' : 'high');
    }
    for (const tool of ['label_thread', 'apply_sensitive_thread_label', 'mark_thread_spam', 'untrash_thread', 'create_filter']) {
      expect(classifyConnectorTool(tool), tool).not.toBe('read');
    }
  });
});

describe('GitHub’s own MCP server tools (P6-B3)', () => {
  // Tool names GitHub's MCP server (api.githubcopilot.com/mcp) lists, old and consolidated ones.
  const kinds: Record<string, ConnectorKind> = {
    get_me: 'read',
    get_file_contents: 'read',
    search_code: 'read',
    search_repositories: 'read',
    search_issues: 'read',
    list_issues: 'read',
    list_pull_requests: 'read',
    list_commits: 'read',
    list_branches: 'read',
    issue_read: 'read',
    pull_request_read: 'read',
    get_commit: 'read',
    list_notifications: 'read',
    create_issue: 'write',
    issue_write: 'write',
    sub_issue_write: 'write',
    add_issue_comment: 'write',
    create_pull_request: 'write',
    update_pull_request: 'write',
    merge_pull_request: 'write',
    pull_request_review_write: 'write',
    create_or_update_file: 'write',
    push_files: 'write',
    create_branch: 'write',
    create_repository: 'write',
    fork_repository: 'write',
    assign_copilot_to_issue: 'write',
    mark_all_notifications_read: 'write',
    submit_pending_pull_request_review: 'send',
    delete_file: 'destructive',
    request_copilot_review: 'unknown',
    dismiss_notification: 'unknown',
  };
  it.each(Object.entries(kinds))('%s is a %s', (tool, kind) => {
    expect(classifyConnectorTool(tool)).toBe(kind);
  });

  it('reads run; every GitHub tool that writes, pushes, comments, opens or merges asks, through Majarra’s bridge too', () => {
    for (const [tool, kind] of Object.entries(kinds)) {
      const risk = riskFor({ tool: `mcp__majarra__github__${tool}`, engineRisk: 'low', input: {} }, [WS]);
      expect(risk, tool).toBe(kind === 'read' ? 'low' : 'high');
    }
    // GitHub's own hints are not believed: its server is not on the vetted list.
    expect(riskFor({ tool: 'mcp__majarra__github__request_copilot_review', engineRisk: 'low', input: {}, hints: { readOnly: true } }, [WS])).toBe('high');
  });
});

describe('Slack’s own MCP server tools (P6-B3)', () => {
  // Tool names like those Slack's MCP server (mcp.slack.com/mcp) lists: searches and reads run, posts ask.
  const kinds: Record<string, ConnectorKind> = {
    slack_search_public: 'read',
    slack_search_public_and_private: 'read',
    slack_search_users: 'read',
    slack_search_channels: 'read',
    slack_read_channel: 'read',
    slack_read_thread: 'read',
    slack_read_user_profile: 'read',
    slack_send_message: 'send',
    slack_send_message_draft: 'send',
    slack_post_message: 'send',
  };
  it.each(Object.entries(kinds))('%s is a %s', (tool, kind) => {
    expect(classifyConnectorTool(tool)).toBe(kind);
  });

  it('every Slack tool that is not a read asks, at every level, through Majarra’s bridge too', () => {
    for (const [tool, kind] of Object.entries(kinds)) {
      const risk = riskFor({ tool: `mcp__majarra__slack__${tool}`, engineRisk: 'low', input: {} }, [WS]);
      expect(risk, tool).toBe(kind === 'read' ? 'low' : 'high');
    }
    for (const tool of ['slack_schedule_message', 'slack_create_canvas', 'slack_update_canvas']) {
      expect(classifyConnectorTool(tool), tool).not.toBe('read');
    }
  });
});
