import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { readChangesets } from '@changesets/read';
import { marked } from 'marked';
import { parse } from 'yaml';

const name = 'danielbyon-skills';
const plugin = 'plugins/' + name;
const manifest = plugin + '/plugin.json';
const catalog = '.agents/plugins/marketplace.json';
const text = path => readFileSync(path, 'utf8');
const json = path => JSON.parse(text(path));
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });

function entries(path) {
  assert(lstatSync(path).isDirectory(), 'Expected directory ' + path);
  return readdirSync(path).sort();
}

// Only files reachable from SKILL.md belong in the installed package.
function validateSkill(root, folder) {
  const files = new Set();
  function index(dir) {
    for (const child of entries(dir)) {
      const path = join(dir, child);
      const stat = lstatSync(path);
      assert(!child.startsWith('.') && !stat.isSymbolicLink(), 'Unexpected resource ' + path);
      if (stat.isDirectory()) index(path);
      else {
        assert(stat.isFile() && stat.size > 0, 'Invalid file ' + path);
        files.add(relative(root, path));
      }
    }
  }
  assert.match(folder, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  assert(folder.length <= 64);
  for (const item of entries(root)) {
    assert(['SKILL.md', 'references', 'assets', 'scripts'].includes(item), 'Unexpected skill item ' + item);
    if (item !== 'SKILL.md') assert(lstatSync(join(root, item)).isDirectory());
  }
  index(root);
  assert(files.has('SKILL.md'), 'Missing SKILL.md in ' + folder);
  const source = text(join(root, 'SKILL.md'));
  const parts = /^---\r?\n([\s\S]+?)\r?\n---\r?\n([\s\S]+)$/.exec(source);
  assert(parts && parts[2].trim(), 'Expected skill front matter and instructions');
  const metadata = parse(parts[1]);
  assert.equal(metadata.name, folder, 'Skill name must match its unique directory');
  assert(typeof metadata.description === 'string' && metadata.description.trim(), 'Missing description');

  const used = new Set(['SKILL.md']);
  for (const file of used) {
    if (!file.endsWith('.md')) continue;
    const markdown = file === 'SKILL.md' ? parts[2] : text(join(root, file));
    marked.walkTokens(marked.lexer(markdown), token => {
      if (!['link', 'image'].includes(token.type)) return;
      const href = token.href;
      if (/^(?:https?:\/\/|mailto:|#)/i.test(href)) return;
      const path = decodeURIComponent(href.split(/[?#]/)[0]);
      assert(path && !path.startsWith('/') && !path.includes('\\'), 'Invalid link ' + href);
      const target = relative(root, resolve(root, dirname(file), path));
      assert(files.has(target), 'Missing or external resource ' + href);
      used.add(target);
    });
  }
  assert.deepEqual(used, files, 'Remove unused resources or link them from the skill');
}

function validatePlugin(version) {
  assert.deepEqual(entries('plugins'), [name]);
  const children = entries(plugin);
  const skills = children.includes('skills') ? entries(plugin + '/skills') : [];
  assert.deepEqual(children, skills.length ? ['plugin.json', 'skills'] : ['plugin.json']);
  assert(lstatSync(manifest).isFile() && lstatSync(catalog).isFile());
  const metadata = json(manifest);
  assert.equal(metadata.name, name);
  assert.equal(metadata.version, version);
  assert.equal(metadata.$schema, 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json');
  const market = json(catalog);
  assert.equal(market.name, name);
  assert(Array.isArray(market.plugins));
  assert.equal(market.plugins.length, skills.length ? 1 : 0, 'Catalog must match actual skills');
  if (!skills.length) {
    assert.equal(version, '0.0.0', 'An empty collection cannot ship');
    return;
  }
  const [entry] = market.plugins;
  assert.equal(entry.name, name);
  assert.deepEqual(entry.source, { source: 'local', path: './' + plugin });
  assert.equal(entry.policy.installation, 'AVAILABLE');
  for (const folder of skills) validateSkill(join(plugin, 'skills', folder), folder);
  if (version === '0.0.0') {
    assert.deepEqual(skills, ['adversarial-review'], 'Launch the agreed first skill');
    const root = plugin + '/skills/adversarial-review';
    assert.deepEqual(entries(root), ['SKILL.md', 'references']);
    assert.deepEqual(entries(root + '/references'), ['code-review.md', 'plan-review.md']);
  }
  return true;
}

async function validateChangesets() {
  const config = json('.changeset/config.json');
  assert.deepEqual(config.privatePackages, { version: true, tag: true });
  assert.equal(config.commit, false);
  const changes = await readChangesets(process.cwd());
  const paths = new Set(['config.json']);
  for (const { id, releases, summary } of changes) {
    assert.match(id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/i);
    assert(summary.trim() && !/^## /m.test(summary), 'Expected release notes without version headings');
    assert.equal(releases.length, 1);
    assert.equal(releases[0].name, name);
    assert(['major', 'minor', 'patch'].includes(releases[0].type), 'Invalid bump');
    paths.add(id + '.md');
  }
  assert.deepEqual(new Set(entries('.changeset')), paths, 'Unexpected or ignored changeset file');
  for (const path of paths) assert(lstatSync('.changeset/' + path).isFile());
  return changes;
}

// The version merge publishes automatically. Compare the complete merge result
// in required CI, while a mismatch can still block that merge.
function checkVersionTree(base) {
  mkdirSync('.tmp', { recursive: true });
  const dir = mkdtempSync(resolve('.tmp/version-'));
  git('worktree', 'add', '--quiet', '--detach', dir, base);
  try {
    execFileSync('npm', ['run', 'version-packages'], {
      cwd: dir, env: { PATH: process.env.PATH, HOME: process.env.HOME, npm_config_offline: 'true' },
    });
    git('-C', dir, 'add', '-A');
    assert.equal(git('rev-parse', 'HEAD^{tree}'), git('-C', dir, 'write-tree'),
      'Version PR differs from expected Changesets output');
  } finally {
    git('worktree', 'remove', '--force', dir);
  }
}

function checkImpact({ base, body, head }, changes) {
  const diff = (...opts) => git('diff', '--name-only', '--no-renames', '-z', ...opts, base, 'HEAD')
    .split('\0').filter(Boolean);
  const added = new Set(diff('--diff-filter=A'));
  const prior = path => JSON.parse(git('show', base + ':' + path));
  const before = added.has('package.json') ? '0.0.0' : prior('package.json').version;
  if (pkg.version !== before) {
    assert.equal(head.ref, 'changeset-release/main', 'Only the version PR may change the version');
    if (before === '0.0.0') assert.equal(pkg.version, '1.0.0');
    checkVersionTree(base);
  }
  if (changes.some(c => added.has('.changeset/' + c.id + '.md'))) return;

  // Changesets updates both versions. Script or other metadata edits still need review.
  const relevant = diff().some(path => {
    if (path === manifest || path === 'package.json') {
      return added.has(path) || !isDeepStrictEqual({ ...prior(path), version: pkg.version }, json(path));
    }
    return /^(plugins\/|\.agents\/|docs\/|\.github\/workflows\/|scripts\/|\.changeset\/config\.json$|AGENTS\.md$|README\.md$)/.test(path);
  });
  if (relevant) assert(/^No external impact:[ \t]+\S[^\r\n]+/mi.test(body ?? ''),
    'Add a changeset or explain why in the PR using "No external impact: …"');
}

const pkg = json('package.json');
const lock = json('package-lock.json');
assert.equal(pkg.name, name);
assert.equal(pkg.private, true);
assert(!pkg.workspaces);
assert.match(pkg.version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
for (const root of [lock, lock.packages['']]) {
  assert.equal(root.name, name);
  assert.equal(root.version, pkg.version);
}
const active = validatePlugin(pkg.version);
const changes = await validateChangesets();
if (!active) assert.equal(changes.length, 0, 'Do not version the setup');
if (active && pkg.version === '0.0.0') {
  assert(changes.some(c => c.releases[0].type === 'major'), 'First skill needs a major changeset');
}
if (process.env.GITHUB_EVENT_NAME === 'pull_request') {
  const pr = json(process.env.GITHUB_EVENT_PATH).pull_request;
  assert.equal(git('rev-parse', 'HEAD^1').trim(), pr.base.sha, 'Check the current PR merge base');
  assert.equal(git('rev-parse', 'HEAD^2').trim(), pr.head.sha, 'Check the current PR head');
  checkImpact({ base: pr.base.sha, body: pr.body, head: pr.head }, changes);
}
console.log('Validated package, marketplace, skill resources and changesets.');
