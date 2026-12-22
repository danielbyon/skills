set -eu

# The action can continue to release creation after a failed tag push. Only
# hand it the tag event once GitHub has the tag, so it cannot tag a later main.
events="$CHANGESETS_OUTPUT.pending"
: > "$events"
CHANGESETS_OUTPUT="$events" npx changeset git-tag
if [[ -s "$events" ]]; then
  tag=$(jq -er .tag "$events")
  git push origin "refs/tags/$tag"
fi
mv "$events" "$CHANGESETS_OUTPUT"
