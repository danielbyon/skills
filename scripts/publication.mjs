import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { authorize } from './authority.mjs';
import { stable } from './version-merge.mjs';

function newer(a, b) {
  const left = a.slice(1).split('.').map(BigInt);
  const right = b.slice(1).split('.').map(BigInt);
  const i = left.findIndex((value, index) => value !== right[index]);
  return i >= 0 && left[i] > right[i];
}

async function inspect(api, target) {
  const { tag, merge } = target;
  const commit = await api.tag(tag);
  assert(commit === null || commit === merge, 'Conflicting tag. Never move it');
  const releases = await api.releases();
  const matching = releases.filter(r => r.tag_name === tag);
  assert(matching.length <= 1, 'Duplicate release');
  const [release] = matching;
  if (release) {
    assert(!release.draft && !release.prerelease && release.published_at &&
      release.name === tag && release.id,
    'Conflicting release identity');
    // For an existing tag GitHub may return its default branch here.
    // The peeled tag is authoritative. Reject a contradictory full object ID.
    if (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(release.target_commitish)) {
      assert.equal(release.target_commitish, merge, 'Conflicting release target');
    }
  }
  const stableTags = releases.filter(r => !r.draft && !r.prerelease && stable.test(r.tag_name))
    .map(r => r.tag_name);
  return { commit, release, stableTags };
}

async function expectedLatest(api, tag, stableTags) {
  const latest = await api.latest();
  assert(latest ? stableTags.includes(latest) : !stableTags.length, 'Missing or inconsistent Latest');
  // A higher version makes this a backfill. GitHub can designate any newer stable release.
  if (latest === tag || !stableTags.some(other => newer(other, tag))) return tag;
  assert(newer(latest, tag), 'Resolve Latest before backfill');
  return latest;
}

async function verify(api, target, latest, id, sleep) {
  for (const delay of [0, 2000, 5000, 10000, 20000, 30000]) {
    if (delay) await sleep(delay);
    const { release, commit } = await inspect(api, target);
    if (release && id) assert.equal(release.id, id, 'Release identity changed');
    if (!release || !commit || !release.immutable) continue;
    if (await api.latest() !== latest) continue;
    if (!await api.attested(target.tag)) continue;
    return { id: release.id, latest, notesEdited: release.body?.trim() !== target.notes };
  }
  throw new Error('Publication unverified. Inspect the original release, tag, Latest and attestation');
}

export async function publish(api, target, { confirmed, sleep = wait } = {}) {
  if (!target) return { status: 'No version change' };
  const { release, stableTags } = await inspect(api, target);
  const latest = await expectedLatest(api, target.tag, stableTags);
  if (release) {
    // Never try to repair or republish an existing release, even after withdrawal.
    const verified = await verify(api, target, latest, release.id, sleep);
    let authority;
    try {
      authority = await authorize(api, target);
    } catch (error) {
      authority = 'No current write authority. ' + error.message;
    }
    return { status: 'Verified existing release (read-only)', authority, ...verified };
  }
  assert(confirmed, 'Administrator must confirm immutable releases first');
  const payload = {
    tag_name: target.tag, name: target.tag, target_commitish: target.merge, body: target.notes,
    draft: false, prerelease: false, make_latest: latest === target.tag ? 'true' : 'false',
  };
  // The native create operation covers both an absent and an exact existing tag.
  // This is the only write. Never retry it after an ambiguous response.
  const decision = await authorize(api, target);
  let created;
  try {
    created = await api.create(payload);
  } catch (error) {
    const state = await inspect(api, target);
    if (!state.release) {
      throw new Error('Create outcome uncertain. Reconcile before rerun. Tag present: ' +
        Boolean(state.commit), { cause: error });
    }
    created = state.release;
  }
  assert(created.id && created.tag_name === target.tag, 'Unexpected creation response');
  console.log('Published ' + target.tag + ' as release ' + created.id + '. Verification pending.');
  const verified = await verify(api, target, latest, created.id, sleep);
  // Flag an instruction withdrawn while the operation was in flight. Do not undo it.
  try {
    await authorize(api, target);
  } catch (error) {
    throw new Error('Published and verified, but authority changed or became unreadable. Reconcile now',
      { cause: error });
  }
  return { status: 'Published and verified', decision, ...verified };
}
