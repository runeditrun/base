"""Completeness and known-environment checks on already published history."""
import os
import subprocess
import tempfile
from git_history import InspectionError
from tree_scan import environment_match
from project_identity import FIELDS, tree_identity

LFS = b'version https://git-lfs.github.com/spec/v1'


def introductions(history):
    """(commit, mode, oid, path) for every entry of every public tree: each is added in some commit's diff against a
    parent (against each parent of a merge, and every entry of a root commit)."""
    records = history.run('log', '-z', '--raw', '--no-renames', '--no-abbrev', '--diff-merges=separate', '--root',
                          '--full-history', '--format=%x01%H', *history.public_revisions).split(b'\0')
    commit = meta = None
    for record in records:
        if meta is not None:
            mode, oid = meta[1:].split(b' ')[1:4:2]
            if mode != b'000000':
                yield commit, mode.decode(), oid.decode(), os.fsdecode(record)
            meta = None
            continue
        record = record.lstrip(b'\n')
        if record.startswith(b'\x01'):
            commit = record[1:].decode()
        elif record.startswith(b':'):
            meta = record


def root_identities(history, commits, identity_rule):
    """Each commit's root project identity, judged once per distinct set of root identity entries. The root trees are
    read in one batch instead of one ls-tree per commit, and the entries' sizes in another."""
    trees = {}
    for commit in commits:
        trees.setdefault(history.commit_tree(commit).decode(), []).append(commit)
    if not trees:
        return
    output = history.run('cat-file', '--batch', input=''.join(tree + '\n' for tree in trees).encode())
    keys, at = {}, 0
    for tree in trees:
        header_end = output.index(b'\n', at)
        oid, kind, size = output[at:header_end].split()
        if oid.decode() != tree or kind != b'tree':
            raise ValueError('unexpected root tree')
        data = output[header_end + 1:header_end + 1 + int(size)]
        at = header_end + 1 + int(size) + 1
        # Without edition.json tree_identity judges nothing (project_identity.py); its entry needs these bytes.
        entries = root_entries(data, len(tree) // 2) if b' edition.json\0' in data else {}
        if 'edition.json' in entries:
            keys.setdefault(tuple(sorted(entries.items())), []).extend(trees[tree])
    blobs = sorted({oid for key in keys for _, (mode, oid) in key if mode not in ('040000', '160000')})
    sizes = {}
    if blobs:
        listing = history.run('cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)',
                              input=''.join(oid + '\n' for oid in blobs).encode()).decode().split('\n')
        for oid, line in zip(blobs, listing):
            name, kind, size = (line.split() + ['', '', ''])[:3]
            if name != oid or kind != 'blob':
                from history_hydration import missing_blob
                raise missing_blob(history, oid)
            sizes[oid] = int(size)
    for key, key_commits in keys.items():
        entries = [dict(path=path, mode=mode, oid=oid, size=sizes.get(oid, 0),
                        kind='tree' if mode == '040000' else 'commit' if mode == '160000' else 'blob')
                   for path, (mode, oid) in key]
        for path in tree_identity(history, entries)[1]:
            for commit in key_commits:
                yield identity_rule(path), path, commit, None


def root_entries(data, width):
    """{name: (mode, oid)} for the identity documents among a raw tree object's entries."""
    entries, at = {}, 0
    while at < len(data):
        space = data.index(b' ', at)
        nul = data.index(b'\0', space)
        name = os.fsdecode(data[space + 1:nul])
        if name in FIELDS:
            entries[name] = (data[at:space].decode().rjust(6, '0'), data[nul + 1:nul + 1 + width].hex())
        at = nul + 1 + width
    return entries


def blob_rules(history, oids, hashes):
    """Check each distinct public blob once, retaining its bytes only for an environment comparison."""
    with tempfile.TemporaryFile() as listing:
        listing.write(''.join(oid + '\n' for oid in oids).encode())
        listing.seek(0)
        reader = subprocess.Popen(['git', '-C', history.repo, 'cat-file', '--batch', '--buffer'], env=history.env,
                                  stdin=listing, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        try:
            for oid in oids:
                header = reader.stdout.readline().split()
                if len(header) != 3 or header[0].decode() != oid or header[1] != b'blob':
                    from history_hydration import missing_blob
                    raise missing_blob(history, oid)
                size = int(header[2])
                head = reader.stdout.read(min(size, len(LFS)))
                remaining = size - len(head)
                data = bytearray(head) if hashes else None
                while remaining:
                    chunk = reader.stdout.read(min(remaining, 1 << 20))
                    if not chunk:
                        raise InspectionError('history.git-failed')
                    if hashes:
                        data.extend(chunk)
                    remaining -= len(chunk)
                if reader.stdout.read(1) != b'\n':
                    raise InspectionError('history.git-failed')
                if head == LFS:
                    yield 'scan.lfs-uninspected', oid
                if hashes and environment_match(data, hashes):
                    yield 'secret.env-match', oid
        finally:
            reader.stdout.close()
            reader.kill()
            reader.wait()


def public_checks(history, hashes, identity_rule, counts):
    """Public content can still block an otherwise clean candidate."""
    blobs = {}
    for commit, mode, oid, path in introductions(history):
        if mode == '160000':
            yield 'scan.submodule-uninspected', path, commit, oid
        else:
            blobs.setdefault(oid, []).append((path, commit))
            if hashes and environment_match(os.fsencode(path), hashes):
                yield 'secret.env-match', path, commit, oid
    counts['publicBlobsChecked'] = len(blobs)
    for rule, oid in blob_rules(history, blobs, hashes):
        for path, commit in blobs[oid]:
            yield rule, path, commit, oid
    yield from root_identities(history, history.public_commits, identity_rule)
