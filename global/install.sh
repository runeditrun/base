#!/bin/sh
# Install the rer command (@runeditrun/rer) for this user:
#
#   curl -fsSL https://runeditrun.com/install.sh | sh
#   curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev owner/repo
#
# It reads the version, tarball and sha512 integrity from the npm registry
# (npm_config_registry, default https://registry.npmjs.org; RER_VERSION=X pins an
# exact version, otherwise the newest version npm has listed for at least 10
# minutes, no newer than latest: for minutes after a publish npm cannot serve the
# new tarball yet; rer update uses the same rule), verifies the download, refuses archives with
# absolute paths, .. entries, links or devices (and anything tar could read
# differently from this script's own check), and installs through the
# package's own `rer cli install`: the same layout as
# `npx -y @runeditrun/rer cli install`. A failure leaves any previous install
# selected and working. It never edits shell profiles: when the launcher is not
# on PATH, the absolute launcher works now, and a run that supplied a command ends
# with the one PATH line to run and keep.
#
# Needs curl and tar. If Node 22 or later is absent, installs the pinned official
# Node release in rer's own data directory. macOS/Linux x64/arm64; Windows: WSL2.

# Everything runs from main, so a partly downloaded script does nothing.
main() {
 set -eu
 # BEGIN COLD RUN BUDGET (generated from foundation/runtime/run-data.mjs)
 cold_run_budget='Allow roughly 500 MB–1 GB of downloads and 1–3 GB of disk space for a first run, including Node, rer, the app and its dependencies. The app and your computer can need more; later runs reuse downloads.'
 # END COLD RUN BUDGET
 printf '%s\n' "$cold_run_budget"
 RER_BUDGET_SHOWN=1
 RER_TRANSFER_NODE_BYTES=0
 export RER_BUDGET_SHOWN RER_TRANSFER_NODE_BYTES
 if [ "${1:-}" = -- ]; then shift; fi
 package='@runeditrun/rer'
 # RER_HOME keeps all of rer in the one folder of its own it names (in an agent
 # sandbox, $PWD/.rer-home): its Node, install root and launcher (data/, bin/) too.
 if [ -n "${RER_HOME:-}" ]; then
  case "$RER_HOME" in /*) ;; *) RER_HOME="$PWD/$RER_HOME" ;; esac
  # Mark it as rer does (cli/rer-home.mjs) before anything lands in it: owner-only, with a .gitignore of '*' so no
  # repository commits the sign-in credential kept there. A folder rer did not make that holds files is refused.
  rer_marker='# Everything rer keeps on this computer, including a sign-in credential. Never commit it.'
  if [ -L "$RER_HOME" ] || { [ -e "$RER_HOME" ] && [ ! -d "$RER_HOME" ]; }; then fail "rer's home $RER_HOME is not a folder (or is a link). Set RER_HOME to a new, empty folder of rer's own."; fi
  if [ "$(head -n 1 "$RER_HOME/.gitignore" 2>/dev/null)" != "$rer_marker" ]; then
   if [ -d "$RER_HOME" ] && [ -n "$(ls -A "$RER_HOME" | grep -vx npm)" ]; then fail "rer's home $RER_HOME already holds files rer did not put there (a repository, a .gitignore of its own), so git could commit the sign-in credential rer keeps there. Move that folder aside, or set RER_HOME to a new, empty folder of rer's own."; fi
   mkdir -p "$RER_HOME"
   printf '%s\n*\n' "$rer_marker" > "$RER_HOME/.gitignore"
  fi
  chmod 700 "$RER_HOME"
  XDG_DATA_HOME=${XDG_DATA_HOME:-$RER_HOME/data}
  export RER_HOME XDG_DATA_HOME
 fi

 case "$(uname -s 2>/dev/null || echo unknown)" in
  Linux | Darwin) ;;
  MINGW* | MSYS* | CYGWIN* | Windows_NT) fail 'native Windows is not supported; run this inside WSL2 (https://learn.microsoft.com/windows/wsl/install).' ;;
  *) fail "this system ($(uname -s 2>/dev/null || echo unknown)) is not supported; rer runs on macOS and Linux (on Windows, inside WSL2)." ;;
 esac
 case "$(uname -m)" in
  x86_64 | amd64 | arm64 | aarch64) ;;
  *) fail "this processor ($(uname -m)) is not supported; rer runs on x64 and arm64." ;;
 esac
 for tool in curl tar; do
  command -v "$tool" >/dev/null 2>&1 || fail "$tool is required. Install it, then run this again."
 done

 registry=${npm_config_registry:-https://registry.npmjs.org}
 registry=${registry%/}
 work=$(mktemp -d "${TMPDIR:-/tmp}/rer-install.XXXXXX")
 trap 'rm -rf "$work"' EXIT
 trap 'exit 130' INT TERM

 # Bootstrap before reading npm metadata; no npm global install or PATH links.
 node_binary=$(command -v node) || node_binary=
 if [ -z "$node_binary" ] || ! "$node_binary" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' >/dev/null 2>&1; then
  install_node
 fi

 curl -fsSL --proto '=http,https' -H 'Accept: application/json' "$registry/@runeditrun%2frer" -o "$work/metadata.json" \
  || fail "could not read $package from $registry."
 # Writes version, tarball URL, integrity, file count and unpacked size, one per line.
 "$node_binary" - "$work/metadata.json" "${RER_VERSION:-}" >"$work/release" <<'NODE' || exit 1
var fs = require('fs');
var wanted = process.argv[3];
function stop(message) { process.stderr.write('rer install: ' + message + '\n'); process.exit(1); }
var metadata;
try { metadata = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')); } catch (error) { stop('the registry answered with something that is not package metadata.'); }
var time = metadata.time || {}, latest = time[(metadata['dist-tags'] || {}).latest];
var settled = Object.keys(metadata.versions || {}).filter(function (v) {
 return time[v] && latest && time[v] <= latest && Date.now() - Date.parse(time[v]) >= 10 * 60000;
}).sort(function (a, b) { return Date.parse(time[a]) - Date.parse(time[b]); }).pop();
var version = wanted || settled;
var release = (metadata.versions || {})[version];
if (!release) stop(wanted ? 'version ' + wanted + ' of @runeditrun/rer is not published.' : 'the registry lists no version of @runeditrun/rer published 10 or more minutes ago, up to latest.');
var dist = release.dist || {};
if (!/^sha512-[A-Za-z0-9+\/]+=*$/.test(dist.integrity || '')) stop('the registry gives no sha512 integrity for ' + version + '.');
if (!dist.tarball) stop('the registry gives no tarball for ' + version + '.');
var minimum = String((release.engines || {}).node || '0').replace(/^>=\s*/, '');
var have = process.versions.node.split('.').map(Number), need = minimum.split('.').map(Number);
for (var i = 0; i < 3; i++) {
 if ((have[i] || 0) > (need[i] || 0)) break;
 if ((have[i] || 0) < (need[i] || 0)) stop('rer ' + version + ' needs Node ' + minimum + ' or later; this is Node ' + process.versions.node + '. Install a newer Node, then run this again.');
}
process.stdout.write([version, dist.tarball, dist.integrity, dist.fileCount === undefined ? '' : dist.fileCount, dist.unpackedSize === undefined ? '' : dist.unpackedSize].join('\n') + '\n');
NODE
 { read -r version; read -r tarball; read -r integrity; read -r files; read -r size; } <"$work/release"

 printf 'Downloading rer %s from %s\n' "$version" "$registry"
 curl -fsSL --proto '=http,https' "$tarball" -o "$work/rer.tgz" || fail "could not download $tarball."
 # The exact bytes the registry names, and nothing tar could write outside its folder.
 "$node_binary" - "$work/rer.tgz" "$integrity" "$files" "$size" <<'NODE' || fail "the download of rer $version was refused; nothing was installed."
var fs = require('fs'), hashes = require('crypto'), zlib = require('zlib');
function stop(message) { process.stderr.write('rer install: ' + message + '\n'); process.exit(1); }
var bytes = fs.readFileSync(process.argv[2]);
if ('sha512-' + hashes.createHash('sha512').update(bytes).digest('base64') !== process.argv[3]) stop('the download does not match the registry\'s sha512 integrity.');
var tar;
try { tar = zlib.gunzipSync(bytes); } catch (error) { stop('the download is not a gzip archive.'); }
function text(block, start, length) { var end = start; while (end < start + length && block[end] !== 0) end++; return block.toString('utf8', start, end); }
function zero(bytes) { for (var z = 0; z < bytes.length; z++) if (bytes[z] !== 0) return false; return true; }
// tar reads a pax extended header too; only path and size (both honoured here)
// and mtime (only a time) may appear, so both readers see the same entries.
function paxFields(data) {
 var fields = {}, at = 0;
 while (at < data.length) {
  var space = data.indexOf(0x20, at), digits = space === -1 ? '' : data.toString('latin1', at, space), length = Number(digits);
  if (!/^[1-9][0-9]*$/.test(digits) || at + length <= space + 1 || at + length > data.length || data[at + length - 1] !== 0x0a) stop('the archive has a damaged extended header.');
  var record = data.toString('utf8', space + 1, at + length - 1), equals = record.indexOf('='), key = record.slice(0, equals), value = record.slice(equals + 1);
  at += length;
  if (equals < 1) stop('the archive has a damaged extended header.');
  if (key === 'linkpath') stop('the archive contains a link.');
  if (key === 'size' && !/^[0-9]+$/.test(value)) stop('the archive has a damaged extended header.');
  if (key !== 'path' && key !== 'size' && key !== 'mtime') stop('the archive has an extended header field this installer does not read (' + key + ').');
  fields[key] = key === 'size' ? Number(value) : value;
 }
 return fields;
}
var offset = 0, count = 0, total = 0, pax = null, ended = false;
while (offset + 512 <= tar.length) {
 var block = tar.subarray(offset, offset + 512);
 if (zero(block)) {
  if (!zero(tar.subarray(offset))) stop('the archive has data after its end.');
  ended = true;
  break;
 }
 var sum = 0;
 for (var i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : block[i];
 if (parseInt(text(block, 148, 8), 8) !== sum) stop('the archive has a damaged header.');
 if (block.toString('latin1', 257, 265) !== 'ustar\u0000' + '00') stop('the archive is not a ustar archive.');
 var sizeField = text(block, 124, 12).trim();
 if (!/^[0-7]+$/.test(sizeField)) stop('the archive has a damaged header.');
 var type = String.fromCharCode(block[156] || 48), length = type !== 'x' && pax && pax.size !== undefined ? pax.size : parseInt(sizeField, 8);
 var data = tar.subarray(offset + 512, offset + 512 + length);
 if (data.length < length) stop('the archive is truncated.');
 offset += 512 + Math.ceil(length / 512) * 512;
 if (type === 'x') {
  if (pax) stop('the archive has two extended headers for one entry.');
  pax = paxFields(data);
  continue;
 }
 var name = pax && pax.path !== undefined ? pax.path : text(block, 345, 155) ? text(block, 345, 155) + '/' + text(block, 0, 100) : text(block, 0, 100);
 pax = null;
 if (type !== '0' && type !== '5') stop('the archive contains a link, device or other special entry (' + name + ').');
 if (name.charAt(0) === '/' || name.split('/').indexOf('..') !== -1 || name.indexOf('\\') !== -1 || name.split('/')[0] !== 'package') stop('the archive contains an unsafe path (' + name + ').');
 if (type === '5' && length !== 0) stop('the archive gives the folder ' + name + ' contents.');
 if (type === '0' && name.charAt(name.length - 1) === '/') stop('the archive gives the file ' + name + ' a folder\'s name.');
 // The registry's file count counts every entry, folders included.
 count++;
 total += length;
}
if (!ended || pax) stop('the archive is truncated.');
if (process.argv[4] !== '' && Number(process.argv[4]) !== count) stop('the archive holds ' + count + ' entries; the registry says ' + process.argv[4] + '.');
if (process.argv[5] !== '' && Number(process.argv[5]) !== total) stop('the archive unpacks to ' + total + ' bytes; the registry says ' + process.argv[5] + '.');
NODE
 RER_TRANSFER_RER_BYTES=$(wc -c < "$work/rer.tgz" | tr -d ' ')
 export RER_TRANSFER_RER_BYTES
 mkdir "$work/stage"
 tar -xzf "$work/rer.tgz" -C "$work/stage" || fail "could not unpack rer $version; nothing was installed."
 "$node_binary" --input-type=module - "$work/stage/package" >"$work/launcher" <<'NODE' || fail 'could not resolve the launcher path.'
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
const root = pathToFileURL(process.argv[2] + '/');
const { layout } = await import(new URL('global/cli/layout.mjs', root));
const { shellQuote } = await import(new URL('cli/node-runtime-cache.mjs', root));
const { home, bin, launcher } = layout();
const standard = bin === join(home, '.local/bin');
console.log([launcher, standard ? '~/.local/bin/rer' : shellQuote(launcher), standard ? '~/.local/bin' : bin].join('\n'));
NODE
 { IFS= read -r launcher; IFS= read -r launcher_command; IFS= read -r launcher_bin_label; } <"$work/launcher"
 launcher_bin=${launcher%/*}
 # A supplied command replaces the app next step. When the launcher is not on
 # the caller's PATH, the closing lines below give the shell step.
 no_next=
 if [ "$#" -gt 0 ]; then no_next=1; fi
 RER_INSTALL_CHANNEL=script RER_INSTALL_NO_NEXT=$no_next "$node_binary" "$work/stage/package/global/rer.mjs" cli install </dev/null \
  || fail "$launcher_command cli install failed; any previous install is still selected."
 if [ "$#" -eq 0 ]; then
  printf 'For Business setup: %s business setup --help\n' "$launcher_command"
  return
 fi
 # The command can tell the person how to run rer again from their own shell,
 # where the launcher may not be on PATH yet.
 RER_INVOKED_AS="$launcher"
 # The caller's own PATH decides whether a later bare `rer` works. Read it before
 # it is extended for the command below. Business connect stays free of shell advice.
 path_step=
 case ":$PATH:" in
  *":$launcher_bin:"* | *":$launcher_bin/:"*) ;;
  *) if [ "$1" != business ]; then path_step=1; fi ;;
 esac
 PATH="$PATH:$launcher_bin"
 export PATH RER_INVOKED_AS
 # The closing lines replace the app's own optional PATH sentence, never repeat it.
 if [ -n "$path_step" ]; then RER_INSTALLER_PATH_STEP=1; export RER_INSTALLER_PATH_STEP; fi
 status=0
 "$launcher" "$@" || status=$?
 if [ "$1" != business ]; then
  printf 'Run a downloaded JavaScript tool with the installed runtime: %s run --script ./tool.mjs [ARGS...]\n' "$launcher_command"
  printf "If you see 'command not found', run \`%s cli path\` and paste the line it prints.\n" "$launcher_command"
 fi
 if [ -n "$path_step" ]; then
  shell_name=${SHELL:-}
  case "${shell_name##*/}" in
   zsh) shell_file='~/.zshrc' ;;
   bash) shell_file='~/.bashrc' ;;
   fish) shell_file='fish user path configuration' ;;
   *) shell_file='this terminal only' ;;
  esac
  printf '\nRequired next step: run the line below; you add %s to PATH in %s. The installer changes no shell file.\n' "$launcher_bin_label" "$shell_file"
  "$launcher" cli path
 fi
 if [ "$1" != business ]; then
  shell_name=${SHELL:-}
  case "${shell_name##*/}" in zsh|bash) printf 'Open a new Terminal window, then `rer` works by name.\n' ;; esac
 fi
 return "$status"
}

install_node() {
 node_version=22.20.0
 case "$(uname -s)" in Darwin) node_os=darwin ;; Linux) node_os=linux ;; esac
 case "$(uname -m)" in x86_64 | amd64) node_arch=x64 ;; arm64 | aarch64) node_arch=arm64 ;; esac
 node_name="node-v$node_version-$node_os-$node_arch"
 data="${XDG_DATA_HOME:-$HOME/.local/share}/rer"
 node_home="$data/runtimes/$node_name"
 if [ ! -x "$node_home/bin/node" ] || [ "$("$node_home/bin/node" --version 2>/dev/null)" != "v$node_version" ]; then
  printf 'Installing Node %s in %s from the checksum-verified nodejs.org release.\n' "$node_version" "$node_home"
  archive="$node_name.tar.gz"
  release="https://nodejs.org/dist/v$node_version"
  curl -fsSL --proto '=https' "$release/SHASUMS256.txt" -o "$work/SHASUMS256.txt" \
   || fail "could not download Node $node_version checksums from nodejs.org."
  curl -fL --proto '=https' "$release/$archive" -o "$work/$archive" \
   || fail "could not download Node $node_version from nodejs.org."
  RER_TRANSFER_NODE_BYTES=$(wc -c < "$work/$archive" | tr -d ' ')
  export RER_TRANSFER_NODE_BYTES
  expected=$(awk -v file="$archive" '$2 == file { print $1 }' "$work/SHASUMS256.txt")
  [ "${#expected}" -eq 64 ] || fail "nodejs.org gives no unique SHA-256 for $archive."
  case "$expected" in *[!0-9a-f]*) fail "nodejs.org gives an invalid SHA-256 for $archive." ;; esac
  if command -v shasum >/dev/null 2>&1; then
   actual=$(shasum -a 256 "$work/$archive")
  elif command -v sha256sum >/dev/null 2>&1; then
   actual=$(sha256sum "$work/$archive")
  else
   fail 'SHA-256 verification needs shasum or sha256sum. Install one, then run this again.'
  fi
  [ "${actual%% *}" = "$expected" ] || fail "Node $node_version does not match nodejs.org's SHA-256; nothing was installed."
  mkdir "$work/node"
  # As root, tar would give this Node to the user its archive names (1000), who could then change what root runs.
  tar -xzf "$work/$archive" -C "$work/node" -o --no-same-permissions || fail "could not unpack Node $node_version."
  [ "$("$work/node/$node_name/bin/node" --version)" = "v$node_version" ] || fail "Node $node_version cannot run on this system."
  mkdir -p "$data/runtimes"
  # Move only into our prefix, and never overlay an existing runtime.
  [ ! -e "$node_home" ] || fail "the private Node runtime at $node_home is damaged; remove that directory and run this again."
  mv "$work/node/$node_name" "$node_home"
 fi
 # A private link lets future launchers and updates find the managed runtime.
 # Node's rename replaces an existing symlink atomically on macOS and Linux.
 "$node_home/bin/node" - "$data" "$node_name" <<'NODE' || exit 1
var fs = require('fs'), path = require('path');
var root = process.argv[2], temporary = path.join(root, '.node-' + process.pid);
try {
 fs.symlinkSync(path.join('runtimes', process.argv[3]), temporary);
 fs.renameSync(temporary, path.join(root, 'node'));
} finally { try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
NODE
 RER_TRANSFER_NODE_DISK=$(du -sk "$node_home" | awk '{printf "%.0f", $1 * 1024}')
 export RER_TRANSFER_NODE_DISK
 node_binary="$node_home/bin/node"
 PATH="$PATH:$node_home/bin"
 export PATH
}

fail() {
 printf 'rer install: %s\n' "$*" >&2
 exit 1
}

main "$@"
