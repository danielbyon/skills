import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { repository } from './version-merge.mjs';

const fields = 'body url author { login } authorAssociation createdAt lastEditedAt editor { login } isMinimized';
const prefix = '/repos/' + repository;
const commentsQuery = subject => 'query($number:Int!, $after:String) {' +
  ' repository(owner:"danielbyon", name:"skills") { subject: ' + subject + '(number:$number) {' +
  ' comments(first:100, after:$after) { nodes { ' + fields +
  ' } pageInfo { hasNextPage endCursor } } } } }';
const mandateQuery = 'query($id:ID!) { node(id:$id) { ... on IssueComment { ' + fields + ' } } }';

export function github(token, request = fetch, run = execFileSync) {
  assert(token, 'Missing GitHub token');
  async function call(path, body, optional = false) {
    const response = await request('https://api.github.com' + path, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2026-03-10' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (optional && response.status === 404) return null;
    if (!response.ok) throw new Error('GitHub ' + path + ' returned ' + response.status);
    const result = await response.json();
    assert(result && !result.errors, 'Unreadable GitHub response from ' + path);
    return result;
  }
  async function list(path) {
    const result = [];
    for (let page = 1; ; page++) {
      const items = await call(prefix + path + '?per_page=100&page=' + page);
      assert(Array.isArray(items));
      result.push(...items);
      if (items.length < 100) return result;
    }
  }
  async function comments(subject, number) {
    const result = [];
    let after = null;
    do {
      const { data } = await call('/graphql', { query: commentsQuery(subject), variables: { number, after } });
      const { nodes, pageInfo } = data.repository.subject.comments;
      result.push(...nodes);
      if (!pageInfo.hasNextPage) return result;
      assert(pageInfo.endCursor && pageInfo.endCursor !== after, 'Invalid comment cursor');
      after = pageInfo.endCursor;
    } while (true);
  }
  return {
    async pull(merge) {
      const pulls = (await list('/commits/' + merge + '/pulls'))
        .filter(pr => pr.merge_commit_sha === merge && pr.base.ref === 'main');
      assert.equal(pulls.length, 1, 'No unique version PR for the integration');
      return call(prefix + '/pulls/' + pulls[0].number);
    },
    commit: sha => call(prefix + '/git/commits/' + sha),
    comments: number => comments('pullRequest', number),
    setup: () => comments('issue', 3),
    async mandate(id) {
      const { data } = await call('/graphql', { query: mandateQuery, variables: { id } });
      return data.node;
    },
    async tag(tag) {
      const ref = await call(prefix + '/git/ref/tags/' + tag, undefined, true);
      if (!ref) return null;
      assert.equal(ref.ref, 'refs/tags/' + tag);
      let { object } = ref;
      const seen = new Set();
      while (object.type === 'tag') {
        assert(!seen.has(object.sha), 'Tag cycle');
        seen.add(object.sha);
        object = (await call(prefix + '/git/tags/' + object.sha)).object;
      }
      assert.equal(object.type, 'commit');
      return object.sha;
    },
    releases: () => list('/releases'),
    latest: async () => (await call(prefix + '/releases/latest', undefined, true))?.tag_name,
    create: payload => call(prefix + '/releases', payload),
    async attested(tag) {
      try {
        run('gh', ['release', 'verify', tag, '--repo', repository], {
          env: { ...process.env, GH_TOKEN: token }, timeout: 45000, stdio: ['ignore', 'pipe', 'pipe'],
        });
        return true;
      } catch (error) {
        if (/no attestations (for tag|found for release)/i.test(String(error.stderr))) return false;
        throw error;
      }
    },
  };
}
