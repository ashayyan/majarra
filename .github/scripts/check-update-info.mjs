// P5-B3, automatic updates: checks what electron-builder wrote for electron-updater before a release
// carries it. The installed app reads latest.yml from the release, downloads the file it names and
// refuses it unless its sha512 matches, so the three must agree with the file that ships.
//
// Usage: node check-update-info.mjs <release dir> <version> <win|linux>
//   win:   latest.yml, Majarra-Setup-<version>.exe and its .blockmap, win-unpacked/resources/app-update.yml
//   linux: latest-linux.yml, Majarra-<version>-x86_64.AppImage, linux-unpacked/resources/app-update.yml
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const [dir, version, platform] = process.argv.slice(2);
if (!dir || !version || !['win', 'linux'].includes(platform ?? '')) {
  process.stderr.write('usage: node check-update-info.mjs <release dir> <version> <win|linux>\n');
  process.exit(2);
}

const problems = [];
const fail = (message) => problems.push(message);

/** The few `key: value` lines electron-builder writes, top level and the first `files` entry. */
function readYaml(file) {
  const top = {};
  const first = {};
  let inFiles = false;
  let entries = 0;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (/^files:\s*$/.test(line)) {
      inFiles = true;
      continue;
    }
    const item = /^ {2}- (\w+): (.*)$/.exec(line);
    const more = /^ {4}(\w+): (.*)$/.exec(line);
    const plain = /^(\w+): (.*)$/.exec(line);
    if (inFiles && item) {
      entries += 1;
      if (entries === 1) first[item[1]] = unquote(item[2]);
    } else if (inFiles && more) {
      if (entries === 1) first[more[1]] = unquote(more[2]);
    } else if (plain) {
      inFiles = false;
      top[plain[1]] = unquote(plain[2]);
    }
  }
  return { top, first, entries };
}

const unquote = (value) => value.trim().replace(/^'(.*)'$/, '$1').replace(/^"(.*)"$/, '$1');

const names =
  platform === 'win'
    ? { info: 'latest.yml', file: `Majarra-Setup-${version}.exe`, unpacked: 'win-unpacked' }
    : { info: 'latest-linux.yml', file: `Majarra-${version}-x86_64.AppImage`, unpacked: 'linux-unpacked' };

const infoPath = path.join(dir, names.info);
const filePath = path.join(dir, names.file);
if (!existsSync(infoPath)) fail(`${names.info} is missing from ${dir}`);
if (!existsSync(filePath)) fail(`${names.file} is missing from ${dir}`);

if (problems.length === 0) {
  const { top, first, entries } = readYaml(infoPath);
  const bytes = readFileSync(filePath);
  const sha512 = createHash('sha512').update(bytes).digest('base64');
  if (top.version !== version) fail(`${names.info} says version ${top.version}, expected ${version}`);
  if (entries !== 1) fail(`${names.info} lists ${entries} files, expected 1`);
  if (first.url !== names.file) fail(`${names.info} names ${first.url}, expected ${names.file}`);
  if (first.sha512 !== sha512) fail(`${names.info}'s sha512 does not match ${names.file}`);
  if (Number(first.size) !== statSync(filePath).size) fail(`${names.info}'s size does not match ${names.file}`);
  if (top.path !== undefined && top.path !== names.file) fail(`${names.info}'s path is ${top.path}, expected ${names.file}`);
  if (top.sha512 !== undefined && top.sha512 !== sha512) fail(`${names.info}'s top-level sha512 does not match`);
  if (platform === 'win' && !existsSync(`${filePath}.blockmap`)) fail(`${names.file}.blockmap is missing`);
}

const appUpdate = path.join(dir, names.unpacked, 'resources', 'app-update.yml');
if (!existsSync(appUpdate)) {
  fail(`app-update.yml is missing from ${names.unpacked}/resources`);
} else {
  const { top } = readYaml(appUpdate);
  if (top.provider !== 'github' || top.owner !== 'ashayyan' || top.repo !== 'majarra') {
    fail(`app-update.yml points at ${top.provider}:${top.owner}/${top.repo}, expected github:ashayyan/majarra`);
  }
  // Unsigned builds: a publisher name would make the updater refuse every unsigned installer.
  if (top.publisherName !== undefined) fail('app-update.yml names a publisher, but the builds are not signed yet');
  if (!top.updaterCacheDirName) fail('app-update.yml has no updaterCacheDirName');
}

if (problems.length > 0) {
  for (const problem of problems) process.stderr.write(`::error::${problem}\n`);
  process.exit(1);
}
process.stdout.write(`${names.info}: version ${version}, ${names.file}, sha512 and size match; app-update.yml points at ashayyan/majarra\n`);
