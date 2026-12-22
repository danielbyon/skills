import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authorize, binding } from '../scripts/authority.mjs';
import { publish } from '../scripts/publication.mjs';
import { github } from '../scripts/github.mjs';
import { repository } from '../scripts/version-merge.mjs';

const sha = c => c.repeat(64);
const target = {
  repository, pr: 12, base: sha('a'), head: sha('b'), tree: sha('c'), merge: sha('d'),
  version: '1.0.0', tag: 'v1.0.0', mergedAt: '2026-12-21T13:00:00Z',
  scope: ['.changeset/launch.md'], notes: '### Major Changes\n\n- Launch',
};
const options = { confirmed: true, sleep: async () => {} };
const owner = { login: 'danielbyon' };
const record = (data, kind = 'release') => ({
  author: owner, authorAssociation: 'OWNER', createdAt: '2026-12-21T12:00:00Z',
  url: 'https://github.com/' + repository + '/pull/12#issuecomment-42',
  body: 'Skills ' + kind + ': ' + JSON.stringify(data), isMinimized: false,
});
const decision = (overrides = {}, release = target) =>
  record({ ...binding(release), state: 'active', authority: 'owner-release', ...overrides });

function remote() {
  const state = { writes: [], comments: [decision()], tags: {}, releases: [], latest: null };
  const api = {
    tag: async tag => state.tags[tag] ?? null,
    releases: async () => state.releases,
    latest: async () => state.latest,
    attested: async () => true,
    comments: async () => state.comments,
    mandate: async () => state.mandate,
    async create(payload) {
      state.writes.push(payload);
      const release = { ...payload, id: state.releases.length + 1, immutable: true, published_at: target.mergedAt };
      state.tags[payload.tag_name] ??= payload.target_commitish;
      if (payload.make_latest === 'true') state.latest = payload.tag_name;
      state.releases.push(release);
      return release;
    },
  };
  return { state, api };
}

test('missing at merge, then exact post-merge grant, then withdrawal permits inspection only', async () => {
  const { api, state } = remote();
  state.comments = [];
  await assert.rejects(publish(api, target, options), /pending/);
  const after = { ...decision(), createdAt: target.mergedAt };
  state.comments = [after];
  await assert.rejects(publish(api, target, options));
  assert.equal(state.writes.length, 0);
  state.comments = [{ ...decision({ merge: target.merge, authority: 'recorded-owner-release' }),
    lastEditedAt: '2026-12-21T15:00:00Z', editor: owner }];
  assert.equal((await publish(api, target, options)).status, 'Published and verified');
  state.comments = [decision({ state: 'revoked' })];
  state.releases[0].body = 'Edited on GitHub';
  const inspection = await publish(api, target, options);
  assert.equal(inspection.notesEdited, true);
  assert.match(inspection.authority, /revoked/);
  state.comments = [];
  assert.match((await publish(api, target, options)).authority, /No current write authority/);
  assert.equal(state.writes.length, 1);
  assert.equal(state.writes[0].body, target.notes);
});

test('stale identities, shared-account integration, duplicate, held and edited records block writes', async () => {
  const { state, api } = remote();
  for (const field of ['repository', 'pr', 'version', 'head', 'base', 'merge', 'tree', 'scope']) {
    state.comments = [decision({ [field]: 'other' })];
    await assert.rejects(publish(api, target, options));
  }
  const normal = decision();
  for (const comments of [
    [normal, normal], [decision({ state: 'hold' })], [decision({ authority: 'merge' })],
    [decision({ expires: '2000-01-01T00:00:00Z' })], [decision({ expires: 'bad' })],
    [{ ...normal, author: { login: 'someone' } }], [{ ...normal, isMinimized: true }],
    [{ ...normal, lastEditedAt: normal.createdAt, editor: { login: 'other' } }],
    [{ ...normal, body: normal.body.replace('{', '{"state":"revoked",') }],
    [normal, { ...normal, body: 'Skills release: malformed' }],
  ]) {
    state.comments = comments;
    await assert.rejects(publish(api, target, options));
  }
  api.comments = async () => { throw new Error('offline'); };
  await assert.rejects(publish(api, target, options), /offline/);
  assert.deepEqual(state.writes, []);
});

test('check the live release mandate, expiry and scope on each attempt', async () => {
  const { api, state } = remote();
  const now = () => Date.parse(target.mergedAt);
  const grant = { version: target.version, scope: target.scope };
  const mandate = { repository, authority: 'release', state: 'active',
    expires: '2027-01-01T00:00:00Z', releases: [grant] };
  state.comments = [decision({ authority: 'release-mandate', mandate: 'IC_test' })];
  state.mandate = record(mandate, 'mandate');
  await authorize(api, target, now);
  state.mandate = { ...record(mandate, 'mandate'), createdAt: null };
  await assert.rejects(authorize(api, target, now), /timestamp/);
  state.mandate = { ...record(mandate, 'mandate'), editor: owner, lastEditedAt: target.mergedAt };
  await assert.rejects(authorize(api, target, now), /Decision does not match/);
  state.comments = [decision({ authority: 'release-mandate', mandate: 'IC_test', merge: target.merge })];
  await authorize(api, target, now);
  for (const change of [{ releases: [] }, { releases: [grant, grant] }, { state: 'revoked' },
    { expires: target.mergedAt }, { authority: 'integration' }, { releases: [{ ...grant, scope: [] }] }]) {
    state.mandate = record({ ...mandate, ...change }, 'mandate');
    await assert.rejects(authorize(api, target, now));
  }
});

test('failed job, partial retry after revocation and conflicting tag never issue another write', async () => {
  const { api, state } = remote();
  await assert.rejects(publish(api, target), /immutable/);
  api.create = async payload => {
    state.writes.push(payload);
    state.tags[target.tag] = target.merge;
    throw new Error('lost connection');
  };
  await assert.rejects(publish(api, target, options), /Tag present: true/);
  state.comments = [decision({ state: 'revoked' })];
  await assert.rejects(publish(api, target, options), /revoked/);
  state.tags[target.tag] = sha('e');
  await assert.rejects(publish(api, target, options), /Conflicting tag/);
  assert.equal(state.writes.length, 1);
});

test('interrupted create, delayed verification and a conflicting existing release', async () => {
  const { api, state } = remote();
  const create = api.create;
  api.create = async payload => {
    await create(payload);
    throw new Error('timeout after write');
  };
  let calls = 0;
  api.attested = async () => ++calls === 3;
  await publish(api, target, options);
  assert.equal(calls, 3);
  api.attested = async () => false;
  await assert.rejects(publish(api, target, options), /unverified/);
  state.releases[0].immutable = false;
  api.attested = async () => true;
  await assert.rejects(publish(api, target, options), /unverified/);
  state.releases[0].target_commitish = sha('f');
  await assert.rejects(publish(api, target, options), /Conflicting release/);
  assert.equal(state.writes.length, 1);
});

test('in-flight withdrawal is reported after observing the outcome', async () => {
  const { api, state } = remote();
  const create = api.create;
  api.create = async payload => {
    state.comments = [decision({ state: 'hold' })];
    return create(payload);
  };
  await assert.rejects(publish(api, target, options), /Reconcile now/);
  assert.equal(state.writes.length, 1);
  assert.equal(state.releases.length, 1);
});

test('queued version pushes around internal changes, existing tag and backfill keep the newer Latest', async () => {
  const { api, state } = remote();
  const later = { ...target, version: '1.10.0', tag: 'v1.10.0', merge: sha('e'), pr: 18 };
  api.comments = async pr => [decision({}, pr === later.pr ? later : target)];
  state.tags[target.tag] = target.merge;
  state.releases.push({ tag_name: 'v8.0.0', draft: true }, { tag_name: 'v9.0.0-beta.1', prerelease: true });
  for (const item of [null, later, null, target, later, target]) await publish(api, item, options);
  assert.deepEqual(state.writes.map(w => [w.target_commitish, w.make_latest]),
    [[later.merge, 'true'], [target.merge, 'false']]);
  assert.equal(state.latest, later.tag);
});

test('a later workflow edit cannot redirect the original release or automatically escalate its token', async () => {
  const { api, state } = remote();
  api.create = async payload => {
    assert.equal(payload.target_commitish, target.merge);
    throw new Error('403 workflow permission required');
  };
  await assert.rejects(publish(api, target, options), error => /403/.test(error.cause.message));
  assert.equal(state.releases.length, 0);
  assert.equal(state.latest, null);
});

test('GitHub adapter reads all pages, peels annotated tags and verifies through gh', async () => {
  let delayed = true;
  const api = github('fixture', async (url, args) => {
    const path = new URL(url).pathname;
    assert.equal(args.headers.Authorization, 'Bearer fixture');
    if (path === '/graphql') {
      const { variables } = JSON.parse(args.body);
      if (variables.id) return Response.json({ data: { node: { id: variables.id } } });
      const comments = { nodes: [variables.after || 'first'],
        pageInfo: { hasNextPage: !variables.after, endCursor: 'second' } };
      return Response.json({ data: { repository: { pullRequest: { comments } } } });
    }
    if (path.includes('/git/ref/tags/')) {
      return Response.json({ ref: 'refs/tags/v1.0.0', object: { type: 'tag', sha: sha('a') } });
    }
    if (path.includes('/git/tags/')) return Response.json({ object: { type: 'commit', sha: target.merge } });
    if (path.endsWith('/pulls')) return Response.json([{ number: 12,
      merge_commit_sha: target.merge, base: { ref: 'main' } }]);
    if (path.endsWith('/pulls/12')) return Response.json({ number: 12 });
    if (args.method === 'POST') return Response.json(JSON.parse(args.body));
    if (path.endsWith('/latest')) return Response.json({ tag_name: target.tag });
    return Response.json(url.endsWith('page=1') ? Array(100).fill({}) : [{ id: 101 }]);
  }, (cmd, args) => {
    assert.equal(cmd, 'gh');
    assert.deepEqual(args, ['release', 'verify', target.tag, '--repo', repository]);
    if (delayed) throw { stderr: 'no attestations found for release' };
  });
  assert.equal((await api.pull(target.merge)).number, 12);
  assert.equal((await api.releases()).length, 101);
  assert.equal(await api.tag(target.tag), target.merge);
  assert.equal(await api.latest(), target.tag);
  assert.equal(await api.attested(target.tag), false);
  delayed = false;
  assert.equal(await api.attested(target.tag), true);
  assert.deepEqual(await api.comments(12), ['first', 'second']);
  assert.deepEqual(await api.mandate('node-id'), { id: 'node-id' });
  assert.deepEqual(await api.create({ name: 'fixture' }), { name: 'fixture' });
  const failure = status => github('fixture', async () => new Response(null, { status }));
  assert.equal(await failure(404).tag(target.tag), null);
  await assert.rejects(failure(403).releases(), /403/);
});

test('GitHub may report main for an existing tag. Verify the peeled commit on every attempt', async () => {
  const { api, state } = remote();
  state.tags[target.tag] = target.merge;
  const create = api.create;
  api.create = async payload => {
    const release = await create(payload);
    release.target_commitish = 'main';
    return release;
  };
  await publish(api, target, options);
  await publish(api, target, options);
  state.tags[target.tag] = sha('f');
  await assert.rejects(publish(api, target, options), /Conflicting tag/);
  assert.equal(state.writes.length, 1);
});
