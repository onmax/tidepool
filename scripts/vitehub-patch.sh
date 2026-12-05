#!/usr/bin/env bash
# Patch the installed vite-hub packages with the build of a ViteHub worktree.
#
#   scripts/vitehub-patch.sh <worktree>
#
# The worktree is the combined branch: fresh origin/main plus the open unit branches, built with
#   pnpm --filter "@vite-hub/*" --filter vite-hub build
# For each installed `vite-hub` and `@vite-hub/*` package whose files differ from the worktree,
# the script copies the built files and the exports into a `pnpm patch` edit dir and commits it.
# It writes patches/SOURCE.json so a reader can tell what the patches contain.
set -euo pipefail

src=$(cd "${1:?usage: vitehub-patch.sh <worktree>}" && pwd)
app=$(cd "$(dirname "$0")/.." && pwd)
work=${PATCH_WORK:-$HOME/.t3/nuxt-fyi-ocean/patch}
cd "$app"

# Packages that are not on npm yet go in vendor/ as a packed tarball, and package.json points at it
# with file:. The tarball name holds the combined commit, so a refresh changes the path.
sha=$(git -C "$src" rev-parse --short=8 HEAD)
vendored=()
for name in ${VENDORED:-@vite-hub/daemon}; do
  pkg_src=$(grep -l "\"name\": \"$name\"" "$src"/packages/*/package.json | head -1 | xargs dirname)
  [[ -d "$pkg_src/dist" ]] || { echo "skip $name: no build in $src"; continue; }
  base="vite-hub-${name#@vite-hub/}"
  file="vendor/$base-$sha.tgz"
  rm -f vendor/"$base"-*.tgz
  tmp=$(mktemp -d)
  (cd "$pkg_src" && pnpm pack --pack-destination "$tmp" >/dev/null)
  mv "$tmp"/*.tgz "$file"
  rmdir "$tmp"
  node --input-type=module - "$name" "$file" <<'JS'
import { readFileSync, writeFileSync } from 'node:fs'
const [name, file] = process.argv.slice(2)
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
pkg.dependencies[name] = `file:${file}`
pkg.dependencies = Object.fromEntries(Object.entries(pkg.dependencies).sort(([a], [b]) => a.localeCompare(b)))
writeFileSync('package.json', `${JSON.stringify(pkg, null, 2)}\n`)
JS
  vendored+=("$file")
  echo "vendored $name as $file"
done

# Installed package name and version pairs, from the lockfile.
mapfile -t installed < <(
  sed -nE "s/^  '?((@vite-hub\/[^@]+)|vite-hub)@([0-9][^':(]*)'?:\$/\1 \3/p" pnpm-lock.yaml | sort -u
)

patched=()
for entry in "${installed[@]}"; do
  read -r name version <<<"$entry"
  pkg_src=$(grep -l "\"name\": \"$name\"" "$src"/packages/*/package.json 2>/dev/null | head -1 | xargs -r dirname || true)
  [[ -n "$pkg_src" && -d "$pkg_src/dist" ]] || { echo "skip $name: no build in $src"; continue; }
  installed_dir=$(find node_modules/.pnpm -maxdepth 1 -name "${name//\//+}@$version*" | head -1)/node_modules/$name
  if diff -rq "$pkg_src/dist" "$installed_dir/dist" >/dev/null 2>&1; then
    echo "skip $name@$version: dist is the same"
    continue
  fi

  edit="$work/$name"
  rm -rf "$edit"
  mkdir -p "$(dirname "$edit")"
  pnpm patch "$name@$version" --edit-dir "$edit" >/dev/null

  # Copy what the package publishes, then the fields that say where it is.
  node --input-type=module - "$pkg_src" "$edit" <<'JS'
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const [from, to] = process.argv.slice(2)
const source = JSON.parse(readFileSync(join(from, 'package.json'), 'utf8'))
const target = JSON.parse(readFileSync(join(to, 'package.json'), 'utf8'))
for (const entry of source.files ?? ['dist']) {
  const path = entry.replace(/\/$/, '')
  if (!existsSync(join(from, path))) continue
  rmSync(join(to, path), { recursive: true, force: true })
  cpSync(join(from, path), join(to, path), { recursive: true })
}
for (const key of ['main', 'module', 'types', 'bin', 'exports', 'typesVersions', 'files']) {
  if (source[key] !== undefined) target[key] = source[key]
  else delete target[key]
}
writeFileSync(join(to, 'package.json'), `${JSON.stringify(target, null, 2)}\n`)
JS

  pnpm patch-commit "$edit" >/dev/null
  patched+=("$name@$version")
  echo "patched $name@$version"
done

# Where the patches came from.
base=$(git -C "$src" merge-base HEAD origin/main)
branches=$(git -C "$src" log --first-parent --merges --format=%s "$base..HEAD" | sed -nE "s/^Merge branch '([^']+)'.*/\1/p")
node --input-type=module - "$src" "$base" "$branches" "${patched[*]:-}" "${vendored[*]:-}" <<'JS' > patches/SOURCE.json
import { execFileSync } from 'node:child_process'
const [src, base, branches, patched, vendored] = process.argv.slice(2)
const git = (...args) => execFileSync('git', ['-C', src, ...args], { encoding: 'utf8' }).trim()
const units = branches.split('\n').filter(Boolean).map((branch) => {
  let pr = null
  try {
    const out = execFileSync('gh', ['pr', 'list', '--repo', 'vite-hub/vitehub', '--head', branch, '--state', 'all', '--json', 'number', '--jq', '.[0].number'], { encoding: 'utf8' }).trim()
    pr = out ? Number(out) : null
  } catch {}
  return { branch, pr }
})
console.log(JSON.stringify({
  combinedCommit: git('rev-parse', 'HEAD'),
  baseCommit: base,
  units,
  patched: patched.split(' ').filter(Boolean),
  vendored: vendored.split(' ').filter(Boolean),
}, null, 2))
JS
echo "wrote patches/SOURCE.json"
