set -euo pipefail

# Run in the protected parent worktree before installing the PR's dependencies.
before=$(jq -er .version package.json)
version=$(git show "$GITHUB_SHA:package.json" | jq -er .version)
[[ "$version" != "$before" ]] || exit 0
[[ "$GITHUB_HEAD_REF" == changeset-release/main ]] ||
  { echo "Only the version PR may change the version" >&2; exit 1; }
[[ "$before" != 0.0.0 || "$version" == 1.0.0 ]] ||
  { echo "The first release must be 1.0.0" >&2; exit 1; }

npm ci --ignore-scripts
npm run version-packages
git add -A
expected=$(git write-tree)
actual=$(git rev-parse "$GITHUB_SHA^{tree}")
[[ "$actual" == "$expected" ]] ||
  { echo "Version PR differs from expected Changesets output" >&2; exit 1; }
