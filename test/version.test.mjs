import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parse } from 'yaml';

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
  function check(body, ref = 'feature') {
    if (body === undefined) return run('node', ['scripts/validate.mjs']);
    const pr = { base: { sha: git('rev-parse', 'HEAD^1') },
      head: { ref, sha: git('rev-parse', 'HEAD^2') }, body };
    const version = workflow('ci').jobs.check.steps.find(step => step.id === 'version');
    run('bash', ['-eo', 'pipefail', '-c', version.run], {
      GITHUB_SHA: git('rev-parse', 'HEAD'), GITHUB_HEAD_REF: ref, RUNNER_TEMP: dirname(root),
    });
    put('.tmp/event.json', { pull_request: pr });
    return run('npm', ['run', 'check'], {
      GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: file('.tmp/event.json'),
    });
  }
  git('init', '-qb', 'main', '--object-format=sha256');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  put('.github/workflows/ci.yml', 'name: Original');
  put('.gitignore', '/.tmp/\n/node_modules/\n');
  commit('Initial');
  for (const path of ['scripts/validate.mjs', 'scripts/check-version.sh', 'scripts/sync-version.mjs',
    'scripts/tag.sh', '.changeset/config.json']) {
    put(path, readFileSync(path, 'utf8'));
  }
  // Both worktrees are siblings under .tmp. Install the real CLI offline from the checkout.
  put('package.json', { ...JSON.parse(readFileSync('package.json')), version: '0.0.0',
    devDependencies: { '@changesets/cli': 'file:../../node_modules/@changesets/cli' } });
  run('npm', ['install', '--package-lock-only', '--ignore-scripts']);
  put(manifest, { ...JSON.parse(readFileSync(manifest)), version: '0.0.0' });
  put(catalog, { ...marketplace, plugins: [] });
  commit('Setup');
  function launch() {
    put(change, major);
    put(catalog, marketplace);
    put(skill + '/SKILL.md', instructions);
    put(skill + '/references/plan-review.md', 'Plan');
    put(skill + '/references/code-review.md', 'Code');
    return commit('Add the first skill');
  }
  return { git, run, file, put, read, commit, check, launch };
}

const workflow = name => parse(readFileSync('.github/workflows/' + name + '.yml', 'utf8'));
const release = workflow('release');
const action = release.jobs.release?.steps.find(s => s.uses?.startsWith('changesets/action@'));

test('only unpublished setup can land before main has a version check', t => {
  const { git, check, put, read } = fixture(t);
  const setup = git('rev-parse', 'HEAD');
  git('switch', '-q', '--detach', 'HEAD^1');
  git('merge', '--no-ff', '-qm', 'Merge setup', setup);
  const verify = () => check('No external impact: unpublished setup.');
  verify();
  put('package.json', { ...JSON.parse(read('package.json')), version: '1.0.0' });
  git('commit', '-qa', '--amend', '--no-edit');
  assert.throws(verify, /Setup must start at 0.0.0/);
});

test('only a version merge tags the private root, even if main advances before the run', t => {
  const { git, run, file, put, read, commit, check, launch } = fixture(t);
  const select = release.jobs.release.steps.find(step => step.id === 'select').run;
  // A local bare remote exercises the actual main check and tag lookup offline.
  git('init', '--bare', '--object-format=sha256', '-q', '.tmp/origin');
  git('remote', 'add', 'origin', file('.tmp/origin'));
  function selected() {
    put('.tmp/output', '');
    run('bash', ['-eo', 'pipefail', '-c', select], {
      GITHUB_SHA: git('rev-parse', 'HEAD'), GITHUB_OUTPUT: file('.tmp/output'),
    });
    return read('.tmp/output').trim();
  }

  check();
  assert.equal(selected(), '', 'empty setup');
  const first = launch();
  git('push', '-q', 'origin', 'main');
  assert.equal(selected(), 'run=true');
  put('README.md', 'Internal change');
  const base = commit('Internal');
  git('push', '-q', 'origin', 'main');
  git('switch', '--detach', '-q', first);
  assert.equal(selected(), '', 'stale preparation must not reset the rolling PR');
  git('switch', '-q', 'main');
  assert.equal(selected(), 'run=true');

  git('switch', '-qc', 'changeset-release/main');
  run('bash', ['-ec', action.with['version-script']]);
  assert.equal(git('tag'), '');
  assert(!existsSync(file(change)));
  for (const path of [manifest, 'package.json', 'package-lock.json']) {
    assert.equal(JSON.parse(read(path)).version, '1.0.0');
  }
  assert.match(read('CHANGELOG.md'), /## 1\.0\.0\n\n### Major Changes\n\n- [a-f0-9]{7}: Launch review\./);
  const head = commit('Version');
  git('switch', '-q', 'main');
  git('merge', '--no-ff', '-qm', 'Version merge', head);
  const merge = git('rev-parse', 'HEAD');
  assert.throws(() => check('No external impact: internal.'), /version PR/);
  check('Generated by Changesets', 'changeset-release/main');
  put('README.md', 'Next internal change');
  commit('Later');
  git('push', '-q', 'origin', 'main');
  assert.equal(selected(), '', 'unchanged version, even when the tag is missing');
  git('switch', '--detach', '-q', merge);
  assert.equal(selected(), 'run=true');

  // A newer publication can finish while this retry is waiting in the queue.
  git('tag', '-a', 'v1.0.1', 'main', '-m', 'Newer release');
  assert.throws(selected, /Newer version tag/);
  assert.equal(read('.tmp/output'), '');
  git('tag', '-d', 'v1.0.1');

  const tag = () => {
    put('.tmp/events', '');
    run('bash', ['-ec', action.with['publish-script']], { CHANGESETS_OUTPUT: file('.tmp/events') });
    return read('.tmp/events').trim();
  };
  git('remote', 'set-url', '--push', 'origin', file('.tmp/unavailable'));
  assert.throws(tag, /failed to push|does not appear to be a git repository|Could not read/);
  assert.equal(read('.tmp/events'), '', 'a failed push must not trigger release creation');
  git('remote', 'set-url', '--push', 'origin', file('.tmp/origin'));
  git('tag', '-d', 'v1.0.0'); // Simulate a fresh runner after the failed local attempt.
  assert.deepEqual(JSON.parse(tag()), {
    type: 'git-tag', tag: 'v1.0.0', packageName: 'danielbyon-skills',
  });
  assert.equal(git('rev-parse', 'v1.0.0^{commit}'), merge);
  assert.equal(git('--git-dir=.tmp/origin', 'rev-parse', 'v1.0.0^{commit}'), merge);
  assert.equal(selected(), '', 'an existing correct tag needs no automatic publication');
  assert.equal(tag(), '', 'a retry must not emit another release event');
  assert.equal(git('tag'), 'v1.0.0');
  git('tag', 'v1.0.0', '-f', base);
  assert.throws(selected, /Conflicting tag/);
  assert.equal(git('rev-parse', 'v1.0.0'), base);
});

test('a version PR must match the Changesets result from the protected base', t => {
  const { git, run, read, put, commit, check, launch } = fixture(t);
  launch();
  run('npm', ['run', 'version-packages']);
  commit('Release 1.0.0');
  put('.changeset/fix.md', major.replace('major', 'patch').replace('Launch review.', 'Correct a typo.'));
  commit('Add patch');
  git('switch', '-qc', 'changeset-release/main');
  run('npm', ['run', 'version-packages']);
  assert.equal(JSON.parse(read('package.json')).version, '1.0.1');
  const head = commit('Version');
  git('switch', '-q', 'main');
  git('merge', '--no-ff', '-qm', 'Version merge', head);
  const verify = () => check('No external impact: generated.', 'changeset-release/main');
  verify();

  // Neither a consistent but incorrect version nor unrelated work can ride the merge.
  const merge = git('rev-parse', 'HEAD');
  for (const variant of ['wrong bump', 'mixed', 'skipped validator', 'changed CLI']) {
    git('switch', '-q', '--detach', merge);
    const pkg = JSON.parse(read('package.json'));
    if (variant === 'wrong bump' || variant === 'skipped validator') {
      if (variant === 'skipped validator') {
        pkg.scripts.check = 'node --check scripts/validate.mjs';
        put('scripts/check-version.sh', 'exit 0\n');
      }
      put('package.json', { ...pkg, version: '9.0.0' });
      run('node', ['scripts/sync-version.mjs']);
      put('CHANGELOG.md', read('CHANGELOG.md').replace('## 1.0.1', '## 9.0.0'));
    } else if (variant === 'changed CLI') {
      const lock = JSON.parse(read('package-lock.json'));
      pkg.devDependencies['@changesets/cli'] = lock.packages[''].devDependencies['@changesets/cli'] = '3.1.0';
      put('package.json', pkg);
      put('package-lock.json', lock);
    } else put('README.md', 'Unrelated edit');
    git('add', '-A');
    git('commit', '-q', '--amend', '--no-edit');
    assert.throws(verify, /expected Changesets output/, variant);
  }
});

test('package script edits require impact evidence even if a changeset is already pending', t => {
  const { git, put, read, check, commit, launch } = fixture(t);
  launch();
  git('switch', '-qc', 'edit');
  const pkg = JSON.parse(read('package.json'));
  pkg.scripts.test += ' --test-reporter=spec';
  put('package.json', pkg);
  commit('Change test script');
  git('switch', '-q', 'main');
  git('merge', '--no-ff', '-qm', 'Integrate script change', 'edit');
  assert.throws(() => check(''), /No external impact/);
  check('No external impact: change test reporting.');
});

test('lockfile-only dependency edits require impact evidence', t => {
  const { git, put, read, check, commit, launch } = fixture(t);
  launch();
  git('switch', '-qc', 'dependency');
  const lock = JSON.parse(read('package-lock.json'));
  lock.packages['node_modules/@changesets/cli'].resolved = '../../node_modules/./@changesets/cli';
  put('package-lock.json', lock);
  commit('Change only the dependency resolution');
  git('switch', '-q', 'main');
  git('merge', '--no-ff', '-qm', 'Integrate lockfile change', 'dependency');
  assert.throws(() => check(''), /No external impact/);
  check('No external impact: normalize the local CLI path.');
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

test('one Changesets job uses the built-in token and keeps ordinary PR checks', () => {
  const ci = workflow('ci');
  assert.equal(ci.jobs.check.name, 'Skills CI');
  assert.deepEqual(ci.on.pull_request.branches, ['main']);
  for (const event of ['opened', 'synchronize', 'reopened']) assert(ci.on.pull_request.types.includes(event));
  assert(!ci.on.pull_request.paths && !ci.jobs.check.if && !ci.jobs.check.steps.some(s => s.if));
  assert.deepEqual(ci.jobs.check.steps.filter(s => s.run).map(s => s.id ?? s.run),
    ['version', 'npm ci --ignore-scripts', 'npm run check', 'npm test']);
  assert.deepEqual(release.on, { push: { branches: ['main'] } });
  assert.equal(release.jobs.release.steps[0].with['fetch-depth'], 0);
  assert.deepEqual(Object.keys(release.jobs), ['release']);
  assert.equal(release.concurrency.queue, 'max');
  assert(!release.concurrency['cancel-in-progress']);
  assert.deepEqual(release.jobs.release.permissions, { contents: 'write', 'pull-requests': 'write' });
  assert(!JSON.stringify(release).includes('secrets.'));
  assert.match(action.uses, /@[a-f0-9]{40}$/);
  assert.equal(action.if, "steps.select.outputs.run == 'true'");
  assert(!('github-token' in action.with));
  assert.equal(action.with['version-script'], 'npm run version-packages');
  assert.equal(action.with['publish-script'], 'bash scripts/tag.sh');
  assert.notEqual(action.with['push-git-tags'], false);
  assert.notEqual(action.with['create-github-releases'], false);
});
