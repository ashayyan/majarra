import { describe, expect, it } from 'vitest';
import { commandEnv } from '../../src/coding/command-env.js';

describe("what a model's command gets of the environment Majarra runs in", () => {
  it('only names on the list pass, so a key or a sign-in never does', () => {
    const kept = { PATH: '/usr/bin', HOME: '/home/me', LANG: 'en_US.UTF-8', LC_ALL: 'C', TZ: 'UTC', TMPDIR: '/tmp', JAVA_HOME: '/opt/java', DOCKER_HOST: 'unix:///run/docker.sock', SSH_AUTH_SOCK: '/run/agent' };
    const left = {
      ANTHROPIC_API_KEY: 'x',
      CLAUDE_CODE_OAUTH_TOKEN: 'x',
      GITHUB_TOKEN: 'x',
      DATABASE_URL: 'postgres://me:secret@db/x',
      SOME_NEW_VENDOR: 'x',
      MAJARRA_X: '1',
      ELECTRON_RUN_AS_NODE: '1',
      NODE_OPTIONS: '--inspect',
      BASH_ENV: '/x',
      LD_PRELOAD: '/x',
    };
    expect(commandEnv({ ...kept, ...left }, 'linux')).toEqual({ ...kept, TERM: 'xterm-256color', COLORTERM: 'truecolor' });
  });

  it('a proxy passes, unless its address holds a password', () => {
    expect(commandEnv({ HTTPS_PROXY: 'http://proxy.corp:8080', no_proxy: 'localhost' }, 'linux')).toMatchObject({ HTTPS_PROXY: 'http://proxy.corp:8080', no_proxy: 'localhost' });
    expect(commandEnv({ HTTPS_PROXY: 'http://me:secret@proxy.corp:8080', http_proxy: 'me:secret@proxy.corp:8080' }, 'linux')).toEqual({ TERM: 'xterm-256color', COLORTERM: 'truecolor' });
  });

  it('on Windows names count in any case and keep the way they are written', () => {
    const kept = { Path: 'C:\\Windows', SystemRoot: 'C:\\Windows', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', USERPROFILE: 'C:\\Users\\me', PATHEXT: '.EXE' };
    expect(commandEnv({ ...kept, OpenAI_Api_Key: 'x', USERDNSDOMAIN: 'x' }, 'win32')).toMatchObject(kept);
    expect(Object.keys(commandEnv({ ...kept, OpenAI_Api_Key: 'x' }, 'win32'))).toHaveLength(7);
    expect(commandEnv({ Path: '/x' }, 'linux')).not.toHaveProperty('Path');
  });
});
