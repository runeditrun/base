"""Scan the complete contents of newly exposed Git entries, including deleted intermediates."""
from pathlib import Path
from tempfile import TemporaryDirectory
from git_history import InspectionError
from gitleaks import inspect


def scan(binary, history, locations, timeout):
    if not locations:
        return []
    with TemporaryDirectory(prefix='publish-blobs-') as directory:
        root = Path(directory)
        owners = {}
        # Each unique pair has its own private directory. This preserves path
        # rules across renames, file/directory transitions and repeated versions.
        for index, ((path, oid), commits) in enumerate(locations.items()):
            if any(part in ('', '.', '..') for part in path.split('/')):
                raise InspectionError('scan.history-incomplete')
            target = root / str(index) / path
            target.parent.mkdir(parents=True)
            target.write_bytes(history.blob(oid))
            owners[target] = (path, commits)
        result = []
        for hit in inspect(binary, 'blobs', str(root), timeout=timeout, redact=False):
            path, commits = owners[root / hit['File']]
            result.extend(dict(hit, File=path, Commit=commit) for commit in commits)
        return result
