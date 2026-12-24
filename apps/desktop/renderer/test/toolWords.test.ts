import { describe, expect, it } from 'vitest';
import { toolStep, toolThing, toolWords } from '../src/chat/toolWords';

describe('a step in plain words', () => {
  it.each([
    ['Bash', 'Ran a command'],
    ['shell', 'Ran a command'],
    ['exec_command', 'Ran a command'],
    ['Read', 'Read a file'],
    ['apply_patch', 'Changed a file'],
    ['Grep', 'Searched the files'],
    ['WebSearch', 'Searched the web'],
    ['mcp__majarra__web_research__search', 'Searched the web'],
    ['mcp__majarra__web_research__read_pages', 'Read a web page'],
    ['mcp__majarra__web_browser__click', 'Used the browser'],
    ['mcp__majarra__pc_control__type', 'Used this PC'],
    ['mcp__majarra__team__delegate', 'Asked a helper'],
    ['mcp__majarra__memory', 'Used its memory'],
    ['mcp__majarra__code__repo_map', 'Searched the files'],
    ['mcp__vercel__get_deployment', 'Checked a Vercel deployment'],
    ['mcp__vercel__list_deployments', 'Checked Vercel deployments'],
    ['mcp__majarra__github__get_issue', 'Checked a GitHub issue'],
    ['mcp__asana__get_task', 'Checked an Asana task'],
    // Three words are an API's name, not a thing's.
    ['mcp__vercel__get_access_to_url', 'Used Vercel'],
    ['mcp__majarra__notion__search', 'Searched Notion'],
    ['mcp__majarra__figma__create_file', 'Used Figma'],
    ['some_new_tool', 'Used some new tool'],
  ])('%s: %s', (tool, words) => {
    expect(toolWords(tool, 'did')).toBe(words);
  });

  it('says a step under way and a step as a thing', () => {
    expect(toolWords('Bash', 'doing')).toBe('Running a command');
    expect(toolWords('Bash', 'thing')).toBe('a command');
    expect(toolWords('mcp__vercel__get_deployment', 'thing')).toBe('a look at a Vercel deployment');
  });

  it('says what a step would do, for the question and its button', () => {
    expect(toolWords('Bash', 'do')).toBe('run this command');
    expect(toolWords('Write', 'do')).toBe('change this file');
    expect(toolWords('mcp__vercel__get_deployment', 'do')).toBe('check a Vercel deployment');
    expect(toolWords('payment', 'do')).toBe('pay');
  });

  it('something sent through an app is called that', () => {
    expect(toolWords('mcp__majarra__gmail__send_email', 'do')).toBe('send this with Gmail');
    expect(toolWords('mcp__majarra__gmail__send_email', 'did')).toBe('Sent something with Gmail');
  });

  it('says what is done inside an app, where the words only name the app', () => {
    expect(toolStep('mcp__stripe__create_refund')).toBe('create refund');
    expect(toolStep('mcp__majarra__web_browser__click')).toBe('click');
    expect(toolStep('mcp__majarra__github__search_issues')).toBe('search issues');
    for (const said of ['Bash', 'mcp__gmail__send_message', 'mcp__vercel__get_deployment', 'mcp__majarra__memory', 'some_new_tool', '', 'mcp__']) expect(toolStep(said)).toBeNull();
    expect(toolThing('mcp__stripe__create_refund')).toBe('a step in Stripe (create refund)');
    expect(toolThing('Edit')).toBe('a change to a file');
  });

  it('never leaves a slot or an engine name behind', () => {
    for (const tool of ['', 'x', '__', 'mcp__', 'mcp__a', 'mcp__majarra__']) expect(toolWords(tool, 'did')).not.toMatch(/[{}]|mcp/);
  });
});
