"""Publication input for a committed snapshot, independent of a worktree."""
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from git_history import InspectionError
from gitleaks import inspect

REGULAR = {'100644', '100755'}
GIT_IDENTITY = {
    'GIT_AUTHOR_NAME': 'Publication scanner', 'GIT_AUTHOR_EMAIL': 'scanner@localhost',
    'GIT_COMMITTER_NAME': 'Publication scanner', 'GIT_COMMITTER_EMAIL': 'scanner@localhost',
}


def entry_identity(entry):
    return entry['mode'], entry['oid']


def context_changed(path, current, released, removed_paths):
    """These are the same-commit inputs used by provenance and reference rules."""
    leaf = path.rsplit('/', 1)[-1]
    lower = leaf.lower()
    return (
        (lower.endswith('.json') and
         (current['declaredSources'] != released['declaredSources'] or
          current['projectIdentity'] != released['projectIdentity']))
        or current['trustBundles'].get(path) != released['trustBundles'].get(path)
        or (lower.endswith(('.md', '.markdown')) and removed_paths)
    )


def regular(history, entries, path):
    entry = entries.get(path)
    if entry and entry['mode'] in REGULAR:
        return history.blob(entry['oid']), entry['mode']
    return None


def batches(entries, limit=16 << 20):
    """Keep a stream of snapshot diffs bounded except for a single larger blob."""
    batch = []
    size = 0
    for entry in entries:
        if entry['mode'] not in REGULAR:
            continue
        if batch and size + entry['size'] > limit:
            yield batch
            batch, size = [], 0
        batch.append(entry)
        size += entry['size']
    if batch:
        yield batch


def scan_snapshots(binary, history, locations, timeout):
    """Run native detector rules on complete postimages, with their Git paths.

    A synthetic root commit streams the original blobs as a patch, including
    multiline matches, binary-attributed paths and rename destinations. Only
    tree and commit objects are written here. The blobs remain in the source
    object database. Native reports are attributed to the original commits.
    """
    if not locations:
        return
    objects = history.run('rev-parse', '--path-format=absolute', '--git-path', 'objects').removesuffix(b'\n')
    if b'\n' in objects:
        raise InspectionError('scan.snapshot-incomplete')
    fmt = history.run('rev-parse', '--show-object-format').decode().strip()
    owners = {}
    first_seen = {}
    for commit, entries in locations.items():
        for entry in entries:
            if entry['mode'] not in REGULAR:
                continue
            key = entry['path'], entry['oid']
            matched = owners.setdefault(key, [])
            if not matched:
                first_seen.setdefault(commit, []).append(entry)
            matched.append(commit)

    with TemporaryDirectory(prefix='publish-snapshots-') as directory:
        root = Path(directory)
        repo = root / 'repo.git'
        env = {**history.env, **GIT_IDENTITY}

        def git(*args, input=None):
            result = subprocess.run(['git', '-C', root, *args], env=env, input=input, capture_output=True)
            if result.returncode:
                raise InspectionError('scan.snapshot-incomplete')
            return result.stdout.strip()

        git('init', '-q', '--bare', '--template=', '--object-format=' + fmt, str(repo))
        (repo / 'objects/info/alternates').write_bytes(objects + b'\n')
        env['GIT_INDEX_FILE'] = str(root / 'index')
        env['GIT_WORK_TREE'] = str(root)
        for entries in first_seen.values():
            for batch in batches(entries):
                git('--git-dir=' + str(repo), 'read-tree', '--empty')
                records = b''.join(
                    entry['mode'].encode() + b' ' + entry['oid'].encode() + b'\t' + os.fsencode(entry['path']) + b'\0'
                    for entry in batch
                )
                git('--git-dir=' + str(repo), 'update-index', '-z', '--index-info', input=records)
                tree = git('--git-dir=' + str(repo), 'write-tree').decode()
                snapshot = git('--git-dir=' + str(repo), '-c', 'commit.gpgSign=false', 'commit-tree', tree,
                               input=b'Committed publication snapshot\n').decode()
                paths = {entry['path']: entry['oid'] for entry in batch}
                for hit in inspect(binary, 'snapshot', str(repo), [snapshot], timeout=timeout, redact=False):
                    if hit.get('Commit') != snapshot or hit.get('File') not in paths:
                        raise InspectionError('scan.snapshot-incomplete')
                    path = hit['File']
                    for commit in owners[path, paths[path]]:
                        yield {**hit, 'Commit': commit}
