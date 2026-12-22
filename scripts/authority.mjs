import assert from 'node:assert/strict';
import { repository } from './version-merge.mjs';

function ownerComment(comments, kind) {
  const prefix = new RegExp('^\\s*Skills ' + kind + '\\s*:', 'im');
  const candidates = comments.filter(c => {
    if (!prefix.test(c.body)) return false;
    assert(c.author?.login, 'Unreadable record author');
    if (c.author.login !== 'danielbyon') return false;
    assert.equal(c.authorAssociation, 'OWNER', 'Unverified Owner association');
    return true;
  });
  assert.equal(candidates.length, 1, 'Publication pending. Expected exactly one Owner ' + kind + ' record');
  return candidates[0];
}

function liveRecord(comment, kind) {
  assert(comment?.author?.login === 'danielbyon' && comment.authorAssociation === 'OWNER',
    'Expected an authenticated owner record');
  assert(!comment.isMinimized && comment.url.startsWith('https://github.com/' + repository + '/'),
    'Hidden or foreign authority record');
  if (comment.lastEditedAt || comment.editor) {
    assert(comment.editor?.login === 'danielbyon' && comment.lastEditedAt, 'Unattributed or foreign edit');
  }
  const prefix = 'Skills ' + kind + ': ';
  const line = comment.body.trim();
  assert(line.startsWith(prefix), 'Invalid ' + kind + ' record');
  const record = JSON.parse(line.slice(prefix.length));
  assert.equal(prefix + JSON.stringify(record), line, 'Use one compact JSON record without duplicate keys');
  assert.equal(record.state, 'active', 'Publication on hold or revoked');
  return record;
}

function decisionTime(comment) {
  const when = Date.parse(comment.lastEditedAt ?? comment.createdAt);
  assert(Number.isFinite(when), 'Missing authority timestamp');
  return when;
}

function expiry(value, now) {
  assert(typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value) &&
    new Date(value).toISOString() === value.replace('Z', '.000Z') && Date.parse(value) > now,
  'Expired or invalid authority');
}

export function binding({ pr, base, head, version, tree, scope }) {
  return { repository, pr, base, head, version, tree, scope };
}

// The authenticated account is shared. Only the operator can attest to the
// underlying instruction. The decision is also the live hold/revocation record.
export async function authorize(api, target, now = Date.now) {
  // A queued job can still carry the old setup variable after a withdrawal.
  const [comments, setup] = await Promise.all([api.comments(target.pr), api.setup()]);
  assert.deepEqual(liveRecord(ownerComment(setup, 'immutability'), 'immutability'), { state: 'active' });
  const comment = ownerComment(comments, 'release');
  const decision = liveRecord(comment, 'release');
  let timestamp = decisionTime(comment);
  const expected = { ...binding(target), state: 'active', authority: decision.authority };
  if ('expires' in decision) expected.expires = decision.expires;
  if (decision.authority === 'release-mandate') {
    assert(typeof decision.mandate === 'string' && decision.mandate.length > 0);
    expected.mandate = decision.mandate;
    const linked = await api.mandate(decision.mandate);
    const mandate = liveRecord(linked, 'mandate');
    timestamp = Math.max(timestamp, decisionTime(linked));
    assert.deepEqual(mandate, {
      repository, authority: 'release', state: 'active', expires: mandate.expires,
      releases: mandate.releases,
    });
    assert(Array.isArray(mandate.releases));
    const grants = mandate.releases.filter(grant => grant.version === target.version);
    assert.deepEqual(grants, [{ version: target.version, scope: target.scope }], 'Outside release mandate');
    expiry(mandate.expires, now());
  } else {
    assert(['owner-release', 'recorded-owner-release'].includes(decision.authority),
      'Integration alone does not authorize a release');
  }
  if (timestamp >= Date.parse(target.mergedAt) || 'merge' in decision) expected.merge = target.merge;
  if ('expires' in decision) expiry(decision.expires, now());
  assert.deepEqual(decision, expected, 'Decision does not match this release');
  return comment.url;
}
