"""Repository plumbing delegated to the installed Git, never decoded in Python."""
import os
from pathlib import Path
import subprocess
from public_base import parse, display, PublicBaseError


class InspectionError(Exception):
    pass


def git_environment():
    env = {k: v for k, v in os.environ.items() if not k.startswith('GIT_')}
    env.update(GIT_TERMINAL_PROMPT='0', GIT_NO_REPLACE_OBJECTS='1', GIT_NO_LAZY_FETCH='1')
    return env


class History:
    def __init__(self, repo, ref='HEAD', public_base=None):
        self.repo = str(Path(repo).resolve())
        self.env = git_environment()
        self.public_commit = self.public_label = None
        public_tags = set()
        self.reader = None
        self.commit = self.run('rev-parse', '--verify', '--end-of-options', ref + '^{commit}').decode().strip()
        if self.run('rev-parse', '--is-shallow-repository').strip() != b'false':
            raise InspectionError('history.shallow')
        if public_base is not None:
            url, branch = parse(public_base, self.repo)
            try:
                self.run('fetch', '--quiet', '--prune', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', '--',
                         url, 'refs/heads/' + branch + ':refs/publish-check/public/base',
                         'refs/tags/*:refs/publish-check/public/tags/*')
                self.public_commit = self.run('rev-parse', 'refs/publish-check/public/base^{commit}').decode().strip()
                self.public_label = display(url) + '#' + branch
                public_tags = set(self.run('for-each-ref', '--format=%(objectname)',
                                           'refs/publish-check/public/tags').decode().splitlines())
            except InspectionError:
                raise PublicBaseError('public-base.fetch-failed') from None
        self.public_revisions = public_revisions = [self.public_commit, *sorted(public_tags)] if public_base else []
        self.revisions = [self.commit, *public_revisions] if public_base else ['--all', self.commit]
        from history_hydration import prepare
        self.hydration = prepare(self)
        # Object membership comes solely from the fetched branch and tags,
        # including their ancestors and nested annotations. No path hints.
        self.public_objects = set(self.run('rev-list', '--objects', '--no-object-names',
                                           *public_revisions).decode().splitlines()) if public_base else set()
        self.candidate_revisions = [self.commit, '--not', *public_revisions] if public_base else self.revisions
        self.commits = self.run('rev-list', *self.candidate_revisions).decode().splitlines()
        self.trees = {}
        self.tree_ids = dict(line.split() for line in self.run('log', '--format=%H %T', *self.revisions).decode().splitlines())
        self.public_commits = self.public_objects.intersection(self.tree_ids)
        self.public_root_trees = {self.tree_ids[c] for c in self.public_commits}
        self.reader = subprocess.Popen(['git', '-C', self.repo, 'cat-file', '--batch'],
                                       env=self.env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)

    def run(self, *args, input=None):
        try:
            result = subprocess.run(['git', '-C', self.repo, '-c', 'core.quotePath=false', *args],
                                    env=self.env, input=input, capture_output=True, timeout=120)
            if result.returncode:
                raise InspectionError('history.git-failed')
            return result.stdout
        except (OSError, subprocess.TimeoutExpired):
            raise InspectionError('history.git-unavailable') from None

    def commit_tree(self, commit):
        known = getattr(self, 'tree_ids', {}).get(commit)
        return known.encode() if known else self.run('rev-parse', commit + '^{tree}').strip()

    def entries(self, commit, recursive=True):
        tree = self.commit_tree(commit).decode()
        key = (tree, recursive)
        if key not in self.trees:
            args = ['ls-tree', '-z', '-l'] + (['-r'] if recursive else []) + [tree]
            entries = []
            for record in self.run(*args).split(b'\0'):
                if not record:
                    continue
                metadata, path = record.split(b'\t', 1)
                mode, kind, oid, size = metadata.split()
                entries.append(dict(path=os.fsdecode(path), mode=mode.decode(), kind=kind.decode(),
                                    oid=oid.decode(), size=int(size) if size != b'-' else 0))
            self.trees[key] = entries
        return self.trees[key]

    def root_entries(self, commit):
        return self.entries(commit, False)

    def read_object(self, oid, kind):
        if not oid or any(c not in '0123456789abcdef' for c in oid):
            raise InspectionError('history.invalid-object')
        self.reader.stdin.write(oid.encode() + b'\n')
        self.reader.stdin.flush()
        header = self.reader.stdout.readline().split()
        if len(header) == 3 and header[:2] == [oid.encode(), kind]:
            size = int(header[2])
            data = self.reader.stdout.read(size)
            if len(data) == size and self.reader.stdout.read(1) == b'\n':
                return data
        if kind == b'blob':
            from history_hydration import missing_blob
            raise missing_blob(self, oid)
        raise InspectionError('history.git-failed')

    def blob(self, oid):
        return self.read_object(oid, b'blob')

    def selected(self, path, commit=None):
        entry = next((e for e in self.entries(commit or self.commit) if e['path'] == path), None)
        return self.blob(entry['oid']) if entry and entry['kind'] == 'blob' else None

    def messages(self, include_public=False):
        for commit in self.commits:
            yield 'commit', commit, self.read_object(commit, b'commit').partition(b'\n\n')[2]
        if include_public:
            for commit in sorted(self.public_commits):
                yield 'commit', commit, self.read_object(commit, b'commit').partition(b'\n\n')[2]

        seen = set()
        # Walk the fetched annotations first. An annotation inside a tag of
        # tags has the same public status as the outer published tag.
        for namespace in ('refs/publish-check/public/tags', 'refs/tags'):
            for record in self.run('for-each-ref', '--format=%(objecttype) %(objectname)', namespace).splitlines():
                kind, oid = record.decode().split()
                while kind == 'tag' and oid not in seen:
                    if oid in self.public_objects and not include_public:
                        break
                    seen.add(oid)
                    raw = self.read_object(oid, b'tag')
                    header, _, message = raw.partition(b'\n\n')
                    yield 'tag', oid, message
                    target, typ = header.split(b'\n', 2)[:2]
                    if not target.startswith(b'object ') or not typ.startswith(b'type '):
                        raise InspectionError('history.invalid-object')
                    oid, kind = target[7:].decode(), typ[5:].decode()

    def close(self):
        if self.reader:
            self.reader.stdin.close()
            self.reader.stdout.close()
            try:
                self.reader.wait(timeout=2)
            except subprocess.TimeoutExpired:
                self.reader.kill()
                self.reader.wait()
            self.reader = None
