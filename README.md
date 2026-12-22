# Daniel Byon’s Skills

The private package `danielbyon-skills` starts at an unpublished `0.0.0`. The catalog stays empty until the first skill, both review references, its local marketplace entry and a major changeset land together. A reviewed merge to protected `main` can deliver instructions before a named release. A release hold alone cannot prevent installation. Resolve distribution holds and known installation failures before merging.

## 1. Contribute

Use Node 24 and Git with SHA-256 support. Run `npm ci --ignore-scripts`, `npm run check` and `npm test`. Tests use temporary repositories without remotes, synthetic decisions and simulated GitHub writes. The integration suite runs on every PR merge result, including generated PRs. A stale PR must be updated and checked again.

Put each skill in `plugins/danielbyon-skills/skills/<name>/SKILL.md`. Give it a unique directory-matching name and description in YAML front matter. Link local resources with relative Markdown links from the skill or a reachable reference. Use `references/`, `scripts/` and `assets/` for required resources only. The marketplace must point to `./plugins/danielbyon-skills` in the same checkout.

For each external change, add a new `.changeset/<short-name>.md` targeting the private package. Describe the effect for users. Use patch for compatible fixes, minor for new skills or compatible capabilities and major for incompatible changes to behavior, names, installation or authority. The launch uses major.

```md
---
"danielbyon-skills": patch
---

Correct a broken checklist link in the review instructions.
```

For relevant internal work without a new changeset, include a line such as `No external impact: correct a typo in a test comment.` in the PR description. Authors and reviewers decide impact. Never use that explanation for a behavior change, including a change in permission expressed only in prose. An existing pending changeset does not cover new work.

## 2. Configure the repository

1. Run **Skills CI** successfully on a setup PR. Within seven days, add that exact check from GitHub Actions to the existing [main ruleset](https://github.com/danielbyon/skills/rules/30180844). Confirm it is active, requires a PR and an up-to-date branch, has no bypass actors and requires zero human approvals. Record the check source, run, head, base and resulting rule on the setup issue. Only if default-branch registration requires it may a reviewed, non-installable setup merge first. Confirm enforcement before the first skill lands.
2. Install a dedicated GitHub App only on this repository. Give it contents write, pull requests write and no bypass or workflow write. Set Actions variable `SKILLS_APP_CLIENT_ID` and secret `SKILLS_APP_PRIVATE_KEY`. Keep the Development Process App untouched. The App maintains `changeset-release/main` so both opening and updating the PR can trigger unattended ordinary CI. Observe both events in the launch pilot. Never put manual changes on this replaceable branch.

   GitHub's [contents write permission](https://docs.github.com/en/rest/releases/releases#create-a-release) also permits release creation. We trust the reviewed workflow to separate these operations. Preparation omits the publish command and disables tag and release creation. The publisher uses its own job token.

3. Before first publication, an authorized administrator enables [immutable releases](https://docs.github.com/en/code-security/how-tos/secure-your-supply-chain/establish-provenance-and-integrity/prevent-release-changes). Verify `gh api -i repos/danielbyon/skills/immutable-releases` returns HTTP 200 and record the dated result on the [setup issue](https://github.com/danielbyon/skills/issues/3). On that issue the Owner maintains one separate comment containing exactly `Skills immutability: {"state":"active"}`. Set Actions variable `SKILLS_IMMUTABLE_RELEASES_CONFIRMED` to `true`. The publisher has no administration access. It reads the live comment before each write because a queued run may retain the old variable.

4. Before disabling immutability, pause version integrations and retries. Edit that same comment to `Skills immutability: {"state":"hold"}`, hold affected release decisions and clear the variable. Stop or drain queued and running attempts, including manual recovery. Reconcile any write already in flight before changing the setting. A hold cannot recall a submitted write. If the setting changes unexpectedly or becomes uncertain, take these steps immediately and inspect every affected release. Re-enabling immutability only protects future releases. Repeat step 3 and recheck release authority before resuming.

## 3. Review and authorize a version

Changesets calculates the version and changelog, then the sync script copies the version to the root lock entries and plugin manifest. There is no npm publication. Ignore any generic npm advice in the generated PR description.

1. Review the **whole** PR against current protected main. Inspect the release impact of every consumed changeset, the calculated version, changelog text, lock metadata and manifest. A workflow, dependency, skill, generator, configuration change or any unexplained delta blocks publication even with green CI. Correct it on an ordinary PR and regenerate. Reproduction of the generated tree is an additional publication check. It cannot judge intent or replace review.
2. With explicit release authority, record one current comment on the version PR, separate from its description. Use the owner account directly or have the authorized Orchestrator record the instruction faithfully. Use the exact one-line format below with compact JSON and real values. The scope is the sorted list of consumed changeset paths in the protected parent. The tree covers the complete reviewed result. Use full Git object IDs from this repository, including all 64 digits for SHA-256.

```text
Skills release: {"repository":"danielbyon/skills","pr":7,"base":"<protected base>","head":"<PR head>","version":"1.0.0","tree":"<PR tree>","scope":[".changeset/adversarial-review.md"],"state":"active","authority":"owner-release"}
```

Use `recorded-owner-release` for an explicit instruction recorded by the Orchestrator. For time-limited grants include `expires` in UTC seconds as below. For a covering standing release mandate use `release-mandate` and include `mandate` with the GitHub node ID of the authenticated issue comment in this repository. The mandate must name the version and exact scope, and must expire. A mandate can list multiple releases.

```text
Skills mandate: {"repository":"danielbyon/skills","authority":"release","state":"active","expires":"2027-01-01T00:00:00Z","releases":[{"version":"1.0.0","scope":[".changeset/adversarial-review.md"]}]}
```

3. The account, merger and integration mandate cannot establish release intent. Keep private instructions private. Update the same decision when the base, head, version or scope changes, after renewed review and fresh authority as needed. Record a hold or revocation immediately by setting `state` to `hold` or `revoked`, update any linked mandate, stop pending attempts and reconcile an in-flight write. A private message cannot stop GitHub by itself. Only the owner account may edit a record. Do not delete evidence.
4. Check the accepted base and head, required CI, review, holds and separate integration authority immediately before integration. Use the [merge API](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request) with `sha` set to the accepted PR head and `merge_method` set to `merge`. Keep strict protection active. Regenerate if the base advances. Only the actual integration on main can be published.
5. Without an applicable decision the version can integrate, but publication remains pending. For a decision or linked mandate made or edited at or after merge time, include `merge` with the exact integration commit. Resolve timestamp ambiguity this way too. Use the original job for retry.

## 4. Verify and recover

The publisher runs independently of preparation. It rebuilds the version from the protected parent, checks the integrated tree and PR identity, inspects the remote tag and releases, and reads live authority before its single native release write. The tag must resolve to the exact merge. The version section in the tagged `CHANGELOG.md` is authoritative. GitHub notes are an editable copy. Inspect any reported drift. An existing publication permits read-only verification even after withdrawal.

1. Check the [publication queue](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency) against merged version PRs. Reconcile missing, interrupted or cancelled runs, including queue overflow. Check the actual tag, release ID, intended commit, immutable flag, Latest and `gh release verify vX.Y.Z --repo danielbyon/skills` with a current SHA-256-capable CLI. Record unresolved propagation separately as **published, verification pending** when creation is confirmed. Never repeat a write to repair verification.
2. Prefer rerunning the original publish job. Recheck all live evidence even after partial failure. A matching tag alone permits completion with current authority. Stop on a conflict. Never delete, move or substitute a tag. If a higher stable version exists, preserve GitHub's designated newer Latest with `make_latest` set to the string `false` and verify that exact tag after backfill. Latest can differ from the highest version. If it is missing, inconsistent or older than the proposed backfill, stop for reconciliation.
3. If the [rerun window](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs) expired, the run is unavailable, or the token is insufficient, require one explicit Owner authorization for that original release only. Record the reason and exact identities on the original PR. Coordinate a single writer by draining or stopping competing attempts and holding new integrations and reruns during recovery. Stop if exclusivity cannot be established.
4. In an isolated, clean checkout of the original merge, confirm it belongs to protected history. Recover the PR, original head, first parent, tree, version, tag, scope and notes from the merge and decision. Use the same `versionMerge`, `bindPull` and `publish` checks used by the original job. Review the original code before giving it any credential. Confirm immutability again. Use a short-lived repository credential with just the required access. A later workflow edit can require additional [workflow permission](https://docs.github.com/en/rest/releases/releases#create-a-release). Grant that only for a demonstrated need and separate authorization. Age alone never requires it. There is no general dispatch.
5. Inspect the result even on timeout. Record the release ID, tag, merge, Latest, attestation, holds, residual issues and credential teardown on the original PR. End temporary access even on failure. Release coordination only after reconciliation. A bad distributed instruction requires a new protected correction or revert and a host refresh or disablement assessment. Preserve active task pins.
