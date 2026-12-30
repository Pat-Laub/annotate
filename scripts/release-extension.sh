#!/bin/sh
# Publish the extension payload, minified, on its own branch, for consumers to vendor with
#   git subtree add --prefix=_extensions/Pat-Laub/annotate <repo> <tag> --squash
# The tag is the version in _extension.yml.
#
# `git subtree split` cannot be used here: this repo *contains* another subtree
# (Pat-Laub/lecture-slides, for the fixture decks), and split dies on that
# subtree's squash commit with "no new revisions were found". Building the
# payload commit directly is simpler and immune to that, and --squash consumers
# never look at its history.
set -eu

PREFIX=_extensions/Pat-Laub/annotate
BRANCH=dist
TAG=v$(git show "HEAD:$PREFIX/_extension.yml" | sed -n 's/^version: //p')
if git rev-parse --verify --quiet "refs/tags/$TAG" >/dev/null; then
  echo "$TAG is already released; raise the version in _extension.yml"; exit 1
fi

# Consumers get minified scripts; main keeps the commented source.
export GIT_INDEX_FILE=$(mktemp)
trap 'rm -f "$GIT_INDEX_FILE"' EXIT
git read-tree "HEAD:$PREFIX"
for f in $(git ls-files -- '*.js' ':!*.min.js'); do
  blob=$(git show "HEAD:$PREFIX/$f" | npx terser --compress --mangle | git hash-object -w --stdin)
  git update-index --cacheinfo 100644 "$blob" "$f"
done
tree=$(git write-tree)
if parent=$(git rev-parse --verify --quiet "$BRANCH"); then
  [ "$(git rev-parse "$parent^{tree}")" = "$tree" ] && {
    echo "payload unchanged since $BRANCH; nothing to release"; exit 1; }
  commit=$(git commit-tree "$tree" -p "$parent" -m "$TAG")
else
  commit=$(git commit-tree "$tree" -m "$TAG")
fi
git branch -f "$BRANCH" "$commit"
git tag -a -m "$(git rev-parse HEAD)" "$TAG" "$commit"
echo "$BRANCH -> $commit  ($TAG)"
git ls-tree --name-only "$commit"
