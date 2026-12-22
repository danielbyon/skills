import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parse } from 'yaml';
import { binding } from '../scripts/authority.mjs';
import { publish } from '../scripts/publication.mjs';
import { bindPull, repository, versionMerge } from '../scripts/version-merge.mjs';

const plugin = 'plugins/danielbyon-skills';
const manifest = plugin + '/plugin.json';
const skill = plugin + '/skills/adversarial-review';
const catalog = '.agents/plugins/marketplace.json';
const change = '.changeset/launch.md';
const major = '---\n"danielbyon-skills": major\n---\n\nLaunch review.\n';
const instructions = '---\nname: adversarial-review\ndescription: Test\n---\n' +
  '[Plan](references/plan-review.md) and [code](references/code-review.md)\n';
const marketplace = { name: 'danielbyon-skills', plugins: [{
  name: 'danielbyon-skills', policy: { installation: 'AVAILABLE' },
  source: { source: 'local', path: './' + plugin },
}] };

function fixture(t) {
  mkdirSync('.tmp', { recursive: true });
  const root = mkdtempSync(resolve('.tmp/fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = path => resolve(root, path);
  const put = (path, data) => {
    mkdirSync(dirname(file(path)), { recursive: true });
    writeFileSync(file(path), typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n');
  };
  const read = path => readFileSync(file(path), 'utf8');
  const run = (cmd, args, env = {}) => execFileSync(cmd, args, {
    cwd: root, stdio: 'pipe', encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: process.env.HOME, npm_config_offline: 'true',
      NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE, ...env },
  }).trim();
  const git = (...args) => run('git', args);
  const commit = msg => {
    git('add', '-A');
    git('commit', '-qm', msg);
    return git('rev-parse', 'HEAD');
  };
  function check(body) {
    if (body === undefined) return run('node', ['scripts/validate.mjs']);
    const pr = { base: { sha: git('rev-parse', 'HEAD^1') },
      head: { sha: git('rev-parse', 'HEAD^2') }, body };
    put('.tmp/event.json', { pull_request: pr });
    return run('node', ['scripts/validate.mjs'], {
      GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: file('.tmp/event.json'),
    });
  }
  git('init', '-qb', 'main', '--object-format=sha256');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  put('.github/workflows/ci.yml', 'name: Original');
  put('.gitignore', '/.tmp/\n/node_modules/\n');
  const init = commit('Initial');
  for (const path of ['scripts/validate.mjs', 'scripts/sync-version.mjs', '.changeset/config.json']) {
    put(path, readFileSync(path, 'utf8'));
  }
  for (const path of ['package.json', 'package-lock.json', manifest]) {
    const data = JSON.parse(readFileSync(path));
    data.version = '0.0.0';
    if (data.packages) data.packages[''].version = '0.0.0';
    put(path, data);
  }
  put(catalog, { ...marketplace, plugins: [] });
  const setup = commit('Setup');
  function launch() {
    put(change, major);
    put(catalog, marketplace);
    put(skill + '/SKILL.md', instructions);
    put(skill + '/references/plan-review.md', 'Plan');
    put(skill + '/references/code-review.md', 'Code');
    return commit('Add the first skill');
  }
  return { root, git, run, file, put, read, commit, check, init, setup, launch };
}

test('real Changesets in a SHA-256 repo, every step through a protected integration', t => {
  const { root, git, run, file, put, read, commit, check, init, setup, launch } = fixture(t);
  check();
  const entry = resolve('scripts/release.mjs');
  put('.tmp/push.json', { ref: 'refs/heads/main', before: init, after: setup });
  const event = { GITHUB_REPOSITORY: repository, GITHUB_EVENT_NAME: 'push', GITHUB_SHA: setup,
    GITHUB_EVENT_PATH: file('.tmp/push.json') };
  assert.match(run('node', [entry], event), /Nothing to publish/);
  assert.throws(() => run('node', [entry], { ...event, GITHUB_EVENT_NAME: 'workflow_dispatch' }));
  assert.equal(versionMerge(root, init, setup), null);
  put('README.md', 'Internal change');
  const internal = commit('Internal');
  assert.equal(versionMerge(root, setup, internal), null);
  const base = launch();
  check();
  assert.equal(versionMerge(root, internal, base), null);
  git('switch', '-qc', 'changeset-release/main');
  run('npm', ['run', 'version-packages']);
  assert.equal(git('tag'), '');
  assert.equal(git('remote'), '');
  assert(!existsSync(file(change)));
  for (const path of [manifest, 'package.json', 'package-lock.json']) {
    assert.equal(JSON.parse(read(path)).version, '1.0.0');
  }
  assert.match(read('CHANGELOG.md'), /## 1\.0\.0\n\n### Major Changes\n\n- [a-f0-9]{7}: Launch review\./);
  const head = commit('Version');
  git('switch', '-q', 'main');
  git('merge', '--no-ff', '-qm', 'Integration', head);
  check('Generated by Changesets');
  const merge = git('rev-parse', 'HEAD');
  const candidate = versionMerge(root, base, merge);
  assert.equal(candidate.version, '1.0.0');
  assert.equal(candidate.notes, read('CHANGELOG.md').split('## 1.0.0\n')[1].trim());
  const repo = { full_name: repository };
  const pr = { number: 7, merged: true, merged_at: '2026-12-20T18:00:01Z', merge_commit_sha: merge,
    base: { repo, ref: 'main' }, head: { repo, ref: 'changeset-release/main', sha: head } };
  const generated = { sha: head, tree: { sha: candidate.tree }, parents: [{ sha: base }] };
  assert.equal(bindPull(root, candidate, pr, generated).head, head);
  assert.throws(() => bindPull(root, candidate, pr, { ...generated, tree: { sha: head } }));
  assert.throws(() => bindPull(root, candidate, pr, { ...generated, parents: [{ sha: internal }] }));
  assert.throws(() => bindPull(root, candidate, { ...pr, head: { ...pr.head, sha: base } }, generated));
  assert.throws(() => bindPull(root, candidate, { ...pr, merge_commit_sha: head }, generated));
  assert.throws(() => versionMerge(root, internal, merge));
  assert.throws(() => versionMerge(root, base, head));
  assert.equal(git('status', '--porcelain'), '');

  for (const path of [skill + '/SKILL.md', '.github/workflows/ci.yml', 'scripts/sync-version.mjs',
    '.changeset/config.json', 'package-lock.json', manifest, 'CHANGELOG.md']) {
    git('switch', '--detach', '-q', merge);
    put(path, path === manifest ? { ...JSON.parse(read(path)), description: 'Unreviewed' } : 'changed');
    git('add', '-A');
    git('commit', '-q', '--amend', '--no-edit');
    const mixed = git('rev-parse', 'HEAD');
    assert.throws(() => versionMerge(root, base, mixed), /Mixed merge/, path);
  }
});

test('operator rehearsal after 31 days with a later workflow on main and a newer Latest', async t => {
  const { root, git, run, put, commit, launch } = fixture(t);
  const base = launch();
  git('switch', '-qc', 'changeset-release/main');
  run('npm', ['run', 'version-packages']);
  const head = commit('Version');
  git('switch', '-q', 'main');
  git('merge', '--no-ff', '-qm', 'Version merge', head);
  const merge = git('rev-parse', 'HEAD');
  const tree = git('rev-parse', 'HEAD^{tree}');
  put('.github/workflows/ci.yml', 'name: Later');
  put('CHANGELOG.md', 'Unrelated later notes');
  const later = commit('Later workflow');
  // The operator has exhausted reruns and arranged exclusive access.
  // Recover in an isolated checkout while leaving main on its newer revision.
  git('switch', '-q', '--detach', merge);
  const repo = { full_name: repository };
  const pr = { number: 7, merged: true, merged_at: '2026-01-01T12:00:00Z', merge_commit_sha: merge,
    base: { repo, ref: 'main' }, head: { repo, ref: 'changeset-release/main', sha: head } };
  const target = bindPull(root, versionMerge(root, base, merge), pr,
    { sha: head, tree: { sha: tree }, parents: [{ sha: base }] });
  const releases = [{ tag_name: 'v1.0.1', immutable: true, published_at: '2026-01-02T12:00:00Z' }];
  const writes = [];
  const grant = { ...binding(target), state: 'active', authority: 'owner-release', merge };
  const api = {
    releases: async () => releases, tag: async () => writes[0]?.target_commitish ?? null,
    latest: async () => 'v1.0.1', attested: async () => true,
    setup: async () => [{ author: { login: 'danielbyon' }, authorAssociation: 'OWNER',
      url: 'https://github.com/' + repository + '/issues/3#issuecomment-2',
      body: 'Skills immutability: {"state":"active"}' }],
    comments: async () => [{ author: { login: 'danielbyon' }, authorAssociation: 'OWNER',
      url: 'https://github.com/' + repository + '/pull/7#issuecomment-1',
      createdAt: '2026-02-01T12:00:00Z', body: 'Skills release: ' + JSON.stringify(grant) }],
    create: async payload => {
      writes.push(payload);
      const result = { ...payload, id: 1, immutable: true, published_at: '2026-02-01T12:01:00Z' };
      releases.push(result);
      return result;
    },
  };
  await publish(api, target, { confirmed: true });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].target_commitish, merge);
  assert.match(writes[0].body, /Launch review/);
  assert.equal(writes[0].make_latest, 'false');
  assert.equal(git('rev-parse', 'main'), later);
});

test('PR impact requires a new changeset or a reason, even with a pending changeset', t => {
  const { git, put, check, commit, launch } = fixture(t);
  git('switch', '-qc', 'pilot');
  launch();
  git('switch', '-q', 'main');
  git('merge', '--no-ff', '-qm', 'Integrate pilot', 'pilot');
  check('');
  git('switch', '-qc', 'edit');
  put(skill + '/references/plan-review.md', 'A correction');
  commit('Correct');
  git('switch', '-q', 'main');
  git('merge', '--no-ff', '-qm', 'Correction', 'edit');
  assert.throws(() => check(''), /No external impact/);
  check('No external impact: correct a typo in a comment.');
});

test('reject broken catalog, names, links, unexplained resources and changesets', t => {
  const { put, check, launch, read, file } = fixture(t);
  launch();
  for (const [path, mutation] of [
    [catalog, { ...marketplace, plugins: [] }],
    [catalog, { ...marketplace, plugins: [{ ...marketplace.plugins[0], source: { path: '../' } }] }],
    [skill + '/SKILL.md', instructions.replace('adversarial-review', 'other')],
    [skill + '/SKILL.md', instructions.replace('plan-review.md', 'missing.md')],
    [skill + '/SKILL.md', instructions + '[escape](../../plugin.json)'],
    [skill + '/SKILL.md', instructions.split(' and')[0]],
    [change, major.replace('major', 'minor')], [change, 'broken'],
    [change, major.replace('danielbyon-skills', 'wrong')],
    [change, major.replace('Launch review.', '')], [change, major.replace('major', 'urgent')],
  ]) {
    const prior = read(path);
    put(path, mutation);
    assert.throws(check, path);
    put(path, prior);
  }
  put(plugin + '/skills/other/SKILL.md', instructions);
  assert.throws(check, /unique directory/);
  rmSync(file(plugin + '/skills/other'), { recursive: true });
  symlinkSync('SKILL.md', file(skill + '/assets'));
  assert.throws(check);
  rmSync(file(skill + '/assets'));
  rmSync(file(skill + '/references/code-review.md'));
  assert.throws(check, /resource/);
});

test('same PR suite, separate credentials, replaceable preparation and queued publication', () => {
  const load = name => parse(readFileSync('.github/workflows/' + name + '.yml', 'utf8'));
  const ci = load('ci');
  assert.equal(ci.jobs.check.name, 'Skills CI');
  assert.deepEqual(ci.on.pull_request.branches, ['main']);
  assert(!ci.on.pull_request.paths && !ci.jobs.check.if && !ci.jobs.check.steps.some(s => s.if));
  assert.deepEqual(ci.jobs.check.steps.filter(s => s.run).map(s => s.run),
    ['npm ci --ignore-scripts', 'npm run check', 'npm test']);
  const workflow = load('release');
  assert.deepEqual(workflow.on, { push: { branches: ['main'] } });
  const { prepare, publish } = workflow.jobs;
  assert(!workflow.concurrency && !publish.needs);
  assert.equal(prepare.concurrency['cancel-in-progress'], '${{ github.run_attempt == 1 }}');
  assert.notEqual(prepare.concurrency.group, publish.concurrency.group);
  assert.equal(publish.concurrency.queue, 'max');
  assert(!publish.concurrency['cancel-in-progress']);
  assert.equal(workflow.permissions.contents, 'read');
  assert.equal(publish.permissions.contents, 'write');
  assert(!JSON.stringify(publish).includes('PRIVATE_KEY'));
  const app = prepare.steps.find(s => s.id === 'app');
  assert.deepEqual(Object.fromEntries(Object.entries(app.with).filter(([key]) => key.startsWith('permission-'))),
    { 'permission-contents': 'write', 'permission-pull-requests': 'write' });
  const action = prepare.steps.find(s => s.uses?.startsWith('changesets/action@'));
  assert.match(action.uses, /@[a-f0-9]{40}$/);
  assert.match(action.with['github-token'], /steps.app.outputs.token/);
  assert.equal(action.with['version-script'], 'npm run version-packages');
  assert(!('publish-script' in action.with));
  assert.equal(action.with['push-git-tags'], false);
  assert.equal(action.with['create-github-releases'], false);
});

test('a retry of A after B cannot reset the rolling PR or retarget publication', t => {
  const { root, setup, launch, file, read } = fixture(t);
  const { prepare, publish } = parse(readFileSync('.github/workflows/release.yml', 'utf8')).jobs;
  assert.equal(prepare.steps[0].with.ref, 'refs/heads/main');
  assert.equal(publish.steps[0].with.ref, undefined);
  const gate = prepare.steps.find(s => s.id === 'pending').run;
  const current = launch();
  const output = file('output');
  writeFileSync(output, '');
  const check = sha => execFileSync('bash', ['-eo', 'pipefail', '-c', gate], {
    cwd: root, env: { PATH: process.env.PATH, GITHUB_SHA: sha, GITHUB_OUTPUT: output },
  });
  check(setup);
  assert.equal(read('output'), '');
  check(current);
  assert.equal(read('output'), 'prepare=true\n');
});
