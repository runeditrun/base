"""Bind native findings to the bytes, paths and proofs in the tree that produced them."""
from pathlib import Path
from assignment import is_assignment
from checksum_maps import ChecksumMaps
from content_identities import ContentIdentities, candidate as identity_candidate
import delta_blobs
from gitleaks import inspect as secrets, rule as secret_rule
from third_party_notices import blob_id
from tree_scan import working_regular


class AssignmentProofs:
    def __init__(self, paths, read_regular, timings, read_origin):
        self.paths, self.read_regular = paths, read_regular
        self.timings, self.read_origin = timings, read_origin
        self.checksums, self.identities = None, {}

    def classified(self, path, hit):
        held = self.read_regular(path)
        if held is None:
            return False
        data, _ = held
        if not is_assignment(data, hit):
            return True
        if identity_candidate(path):
            if path not in self.identities:
                self.identities[path] = self.timings.call('identities.prepare', ContentIdentities,
                    {path: data}, self.read_regular, self.read_origin)
            return self.identities[path].matches(path, hit)
        if self.checksums is None:
            self.checksums = self.timings.call('checksums.prepare', ChecksumMaps, self.paths, self.read_regular)
        return self.checksums.matches(data, hit)


def committed_reader(history, entries):
    def read(path):
        entry = entries.get(path)
        if entry and entry['kind'] == 'blob' and entry['mode'] in ('100644', '100755'):
            return history.blob(entry['oid']), entry['mode']
        return None
    return read


def inspect_files(binary, history, delta, locations, entries_by_commit, working_paths, timings, timeout, copy_origins, add):
    root = Path(history.repo)
    working_read = lambda path: working_regular(root, path)
    proofs = {}
    modes = ('blobs', 'git', 'dir') if history.public_commit else ('git', 'dir')
    for mode in modes:
        if mode == 'blobs':
            hits = timings.call('gitleaks.blobs', delta_blobs.scan, binary, history, locations, timeout)
        elif mode == 'git' and not history.commits:
            continue
        else:
            hits = timings.call('gitleaks.' + mode, secrets, binary, mode, history.repo,
                                history.candidate_revisions, timeout=timeout, redact=False)
        for hit in hits:
            path, commit = hit.get('File', '.'), hit.get('Commit') or history.commit
            if mode == 'dir' and Path(path).is_absolute():
                path = Path(path).relative_to(root).as_posix()
            entries = entries_by_commit.get(commit, {})
            entry = entries.get(path)
            oid = entry['oid'] if entry and entry['kind'] == 'blob' else None
            if mode == 'dir':
                held = working_read(path) if path in delta.published else None
                published = held and delta.published_commit(path, blob_id(held[0], len(history.commit)), held[1])
                scope = 'pre-existing' if published else 'working-tree'
            else:
                scope = ('pre-existing' if entry and delta.published_commit(path, oid, entry['mode'])
                         else 'release-tree' if commit == history.commit else 'newly-public')
            if hit['RuleID'] in ('generic-api-key', 'hex-api-key'):
                tree = 'working-tree' if mode == 'dir' else commit
                if tree not in proofs:
                    paths, read = (working_paths, working_read) if mode == 'dir' else (entries, committed_reader(history, entries))
                    proofs[tree] = AssignmentProofs(paths, read, timings, copy_origins.read)
                if proofs[tree].classified(path, hit):
                    continue
            add(secret_rule(hit['RuleID']), path, commit, oid, scope, scanner_rule=hit['RuleID'])
