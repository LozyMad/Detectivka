#!/usr/bin/env bash
# Preserve the server's existing game.js edits with a checked three-way merge.
set -Eeuo pipefail
repo=/home/detectum/apps/Detectivka
test "$(id -un)" = detectum
cd "$repo"
test "$(pwd -P)" = "$repo"
test "$(git symbolic-ref --short HEAD)" = main
git diff --cached --quiet || { echo "Index has staged changes. Stopped."; exit 1; }
git fetch --no-tags origin main
target=$(git rev-parse origin/main)
base=$(git rev-parse HEAD)
git merge-base --is-ancestor "$base" "$target" || { echo "A fast-forward update is required. Stopped."; exit 1; }
backup=$(mktemp -d /home/detectum/legacy-login-backup.XXXXXX)
cp -p frontend/js/game.js "$backup/server-game.js"
git diff --binary HEAD -- frontend/js/game.js > "$backup/game.patch"
git status --short > "$backup/status.txt"
git show "$base:frontend/js/game.js" > "$backup/base-game.js"
git show "$target:frontend/js/game.js" > "$backup/new-game.js"
digest=$(git hash-object frontend/js/game.js)
if ! git merge-file -p "$backup/server-game.js" "$backup/base-game.js" "$backup/new-game.js" > "$backup/merged-game.js"; then
    echo "game.js has a merge conflict. The working site was not changed."
    echo "Backup: $backup"
    exit 1
fi
node --check "$backup/merged-game.js"
test "$(git rev-parse HEAD)" = "$base"
test "$(git hash-object frontend/js/game.js)" = "$digest"
if ! git diff --quiet -- frontend/js/game.js; then
    git stash push -m "Preserve server game before retiring login" -- frontend/js/game.js
    git rev-parse refs/stash > "$backup/stash-id.txt"
fi
if ! git merge --ff-only "$target"; then
    cp -p "$backup/server-game.js" frontend/js/game.js
    echo "Update stopped. Original game.js restored. Backup: $backup"
    exit 1
fi
cp "$backup/merged-game.js" frontend/js/game.js
node --check frontend/js/game.js
node --test scripts/test-legacy-login.cjs scripts/test-server-stability.cjs scripts/test-admin-stability.cjs scripts/test-game-stability.cjs
pm2 restart detectivka
git log -1 --oneline
pm2 status
echo "Update complete. Server game changes preserved. Backup: $backup"
