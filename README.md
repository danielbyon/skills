# Daniel Byon’s Skills

The private package `danielbyon-skills` starts at an unpublished `0.0.0`. The catalog stays empty until the first skill, both review references, its local marketplace entry and a major changeset land together. A reviewed merge to protected `main` can deliver instructions before a named release. A release hold alone cannot prevent installation. Resolve distribution holds and known installation failures before merging.

## 1. Contribute

Use Node 24 and Git with SHA-256 support. Run `npm ci --ignore-scripts`, `npm run check` and `npm test`. Tests run the real Changesets CLI in temporary repositories with a local Git remote. They never contact GitHub or publish to npm. The integration suite runs on every PR merge result, including generated PRs. A stale PR must be updated and checked again.

Put each skill in `plugins/danielbyon-skills/skills/<name>/SKILL.md`. Give it a unique directory-matching name and description in YAML front matter. Link local resources with relative Markdown links from the skill or a reachable reference. Use `references/`, `scripts/` and `assets/` for required resources only. The marketplace must point to `./plugins/danielbyon-skills` in the same checkout.

For each external change, add a new `.changeset/<short-name>.md` targeting the private package. Describe the effect for users. Use patch for compatible fixes, minor for new skills or compatible capabilities and major for incompatible changes to behavior, names, installation or authority. The launch uses major.

```md
---
"danielbyon-skills": patch
---

Correct a broken checklist link in the review instructions.
```

For relevant internal work without a new changeset, include a line such as `No external impact: correct a typo in a test comment.` in the PR description. This includes dependency changes confined to the lockfile. Authors and reviewers decide impact. Never use that explanation for a behavior change, including a change in permission expressed only in prose. An existing pending changeset does not cover new work.

## 2. Set up GitHub

1. Require **Skills CI** from GitHub Actions on up-to-date PRs under the [main ruleset](https://github.com/danielbyon/skills/rules/30180844). Keep zero required human approvals and no bypass actors.
2. Before the first skill lands, enable **Allow GitHub Actions to create and approve pull requests** in [Actions settings](https://github.com/danielbyon/skills/settings/actions). Changesets uses the built-in `GITHUB_TOKEN` with contents and pull requests write access. The workflow never approves its own PR.
3. Before merging the first version PR, enable [release immutability](https://docs.github.com/en/code-security/how-tos/secure-your-supply-chain/establish-provenance-and-integrity/prevent-release-changes) and record verification on [the setup issue](https://github.com/danielbyon/skills/issues/3). Stop version merges if that setting becomes uncertain. Before changing the setting, let queued and running releases finish or cancel them and verify the resulting tags and releases.

## 3. Review and release

A push to protected `main` with pending changesets opens or updates **Version Skills**. Changesets calculates the version and changelog. The sync script updates the plugin manifest and lockfile. Preparation needs contents write access to update the branch and shares the publication job’s token. Review changes to its scripts and dependencies as write-enabled code before merging them to `main`. Make corrections in ordinary PRs because Changesets replaces the contents of `changeset-release/main`.

1. On creation and each update, select **Approve workflows to run** [when GitHub prompts](https://docs.github.com/en/actions/concepts/security/github_token#when-github_token-triggers-workflow-runs). This starts the same required CI as every other PR. It grants no merge approval.
2. Before installing PR dependencies, Skills CI runs the protected base’s version check in a separate worktree. For a version change it installs that base’s locked dependencies, regenerates the version and compares the entire tree to the proposed merge. Review the full diff against current main. Verify the consumed changesets, version, changelog, manifest and lockfile. The PR supplies the CI workflow, so review workflow edits separately from version bumps. Stop for any release hold, stale base, failed check or unrelated change. Recheck the current head before merging.
3. **Merging the version PR authorizes immediate publication.** Changesets runs `git-tag` on that merge, pushes the tag and creates the GitHub release from the changelog. No separate comment or approval follows. The private package never goes to npm. Setup and unchanged-version pushes cannot publish a missing release.

## 4. Verify or recover

Check the [release run](https://github.com/danielbyon/skills/actions/workflows/release.yml), the tag’s peeled commit against the version merge, the release notes against the tagged `CHANGELOG.md`, immutability, Latest and `gh release verify vX.Y.Z --repo danielbyon/skills`. Record the first live result under [the pilot](https://github.com/danielbyon/skills/issues/4).

1. If a run is missing, interrupted or failed, inspect both the remote tag and GitHub release first. With neither present, rerun the original version push. Stop on a conflict or a newer release. The queued job checks for later version tags again before publishing. If one exists, stop for an authorized backfill decision. Never move a tag or substitute current main.
2. Changesets skips existing tags. If the exact tag exists without a release, verify its commit and finish the release from that tag and its changelog entry using `gh release create --verify-tag` under authorized recovery. Preserve a newer Latest with `--latest=false` on a backfill.
3. If the release already exists, verify it without publishing again. Recheck delayed attestations separately. A distributed mistake needs a protected correction or revert and a host refresh assessment.
