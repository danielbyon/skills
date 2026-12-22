import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

export const repository = 'danielbyon/skills';
export const stable = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

// Reproduce the reviewed transformation from the protected parent. Comparing
// entire trees also covers deletions, modes and files not known to this script.
// This never chooses which PR checks run.
function reproduce(root, base) {
  mkdirSync(resolve(root, '.tmp'), { recursive: true });
  const dir = mkdtempSync(resolve(root, '.tmp/version-'));
  try {
    git(root, 'worktree', 'add', '--quiet', '--detach', dir, base);
    try {
      execFileSync('npm', ['run', 'version-packages'], {
        cwd: dir,
        env: { PATH: process.env.PATH, HOME: process.env.HOME, npm_config_offline: 'true',
          NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE },
      });
      git(dir, 'add', '-A');
      return git(dir, 'write-tree');
    } finally {
      git(root, 'worktree', 'remove', '--force', dir);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function versionMerge(root, before, after) {
  const rev = ref => git(root, 'rev-parse', '--verify', ref);
  const show = (commit, file) => git(root, 'show', commit + ':' + file);
  const read = (commit, path) => JSON.parse(show(commit, path));
  assert.equal(rev('HEAD'), after, 'Run on the original integration commit');
  assert.equal(rev('HEAD^1'), before, 'Expected one integration on protected main');
  if (!git(root, 'ls-tree', before, '--', 'package.json')) return null;
  const { version } = read(after, 'package.json');
  const prior = read(before, 'package.json').version;
  if (prior === version) return null;
  const tag = 'v' + version;
  assert(stable.test(tag) && version !== '0.0.0', 'Expected a stable version');
  if (prior === '0.0.0') assert.equal(version, '1.0.0');
  assert.equal(read(after, 'plugins/danielbyon-skills/plugin.json').version, version);
  assert.equal(read(after, '.agents/plugins/marketplace.json').plugins.length, 1);
  const scope = git(root, 'ls-tree', '-r', '--name-only', before, '--', '.changeset')
    .split('\n').filter(path => path.endsWith('.md'));
  assert(scope.length, 'Missing changesets');
  const tree = rev('HEAD^{tree}');
  assert.equal(reproduce(root, before), tree, 'Mixed merge or incorrect version output');
  const entries = show(after, 'CHANGELOG.md').split(/^## /m).slice(1);
  const matches = entries.filter(entry => entry.startsWith(version + '\n'));
  assert(matches.length === 1 && matches[0] === entries[0], 'Missing or ambiguous changelog entry');
  const notes = matches[0].slice(version.length).trim();
  assert(notes, 'Empty changelog entry');
  return { repository, base: before, merge: after, tree, scope, version, notes, tag };
}

export function bindPull(root, target, pr, commit) {
  assert.equal(pr.merged, true);
  assert.equal(pr.merge_commit_sha, target.merge);
  assert.equal(pr.base.repo.full_name, repository);
  assert.equal(pr.base.ref, 'main');
  assert.equal(pr.head.repo.full_name, repository);
  assert.equal(pr.head.ref, 'changeset-release/main');
  assert(Number.isSafeInteger(pr.number) && Number.isFinite(Date.parse(pr.merged_at)));
  assert.equal(commit.sha, pr.head.sha);
  assert.equal(commit.tree.sha, target.tree, 'Merged content differs from the reviewed head');
  assert.deepEqual(commit.parents.map(p => p.sha), [target.base], 'Regenerate on the current base');
  const parents = git(root, 'show', '-s', '--format=%P', target.merge).split(' ');
  assert(parents.length <= 2 && parents[0] === target.base);
  if (parents.length === 2) assert.equal(parents[1], pr.head.sha);
  return { ...target, pr: pr.number, head: pr.head.sha, mergedAt: pr.merged_at };
}
