import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { binding } from './authority.mjs';
import { github } from './github.mjs';
import { publish } from './publication.mjs';
import { bindPull, repository, versionMerge } from './version-merge.mjs';

const env = process.env;
assert.equal(env.GITHUB_EVENT_NAME, 'push');
assert.equal(env.GITHUB_REPOSITORY, repository);
const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
assert.equal(event.ref, 'refs/heads/main');
assert.equal(event.after, env.GITHUB_SHA);
assert(!event.forced && !event.deleted);
const root = process.cwd();
const candidate = versionMerge(root, event.before, event.after);
if (candidate) {
  const api = github(env.GH_TOKEN);
  const pr = await api.pull(candidate.merge);
  const target = bindPull(root, candidate, pr, await api.commit(pr.head.sha));
  console.log('Merged version PR', { ...binding(target), merge: target.merge });
  console.log(await publish(api, target, { confirmed: env.IMMUTABLE_RELEASES_CONFIRMED === 'true' }));
} else {
  console.log('No version change. Nothing to publish.');
}
