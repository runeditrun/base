"""Decide which path, bytes and same-tree policy inputs public history already covers."""
from credential_assignments import text_rules
from hygiene_config import CONFIG, load_config
from tree_scan import context
from project_identity import FIELDS


def signature(path, config):
    # These are the per-tree inputs used by provenance_text, reference_sets and
    # trust-anchor inspection. @message spellings can also be real filenames.
    markdown = path.lower().endswith(('.md', '.markdown')) or path in ('@commit-message', '@tag-message')
    return (config['declaredSources'] if path.lower().endswith('.json') else None,
            config['projectIdentity'] if path in FIELDS else None,
            config['trustBundles'].get(path), config['localPaths'] if markdown else None)


class LocalPathLookups:
    """Record exactly which membership tests the Markdown parser used."""
    def __init__(self, paths):
        self.paths, self.used = paths, {}

    def __contains__(self, name):
        self.used[name] = name in self.paths
        return self.used[name]


class TreeDelta:
    def __init__(self, history, config, policy, timings, hashes, public_entries):
        self.history, self.timings, self.hashes = history, timings, hashes
        self.config, self.policy = config, policy
        self.cache = {}
        self.public_paths_retained = {}
        self.tip_oids = {}
        self.published = {}
        self.public_contexts = {}
        for commit, mode, oid, path in public_entries:
            if mode != '160000':
                self.published.setdefault(path, {}).setdefault((oid, mode), commit)
        if history.public_commit:
            # Prefer the current public context for entries still at the tip.
            for entry in history.entries(history.public_commit):
                if entry['kind'] == 'blob':
                    path, oid, mode = entry['path'], entry['oid'], entry['mode']
                    self.tip_oids[path] = oid
                    self.published.setdefault(path, {})[oid, mode] = history.public_commit
            self.public_context(history.public_commit)

    def public_context(self, commit):
        if commit not in self.public_contexts:
            policy = self.history.selected(CONFIG, commit)
            changed = self.policy != policy
            config = {**self.config, **load_config(policy)} if changed else self.config
            public, _ = context(self.history, commit, config)
            self.public_contexts[commit] = public, changed
        return self.public_contexts[commit]

    def published_commit(self, path, oid, mode):
        return self.published.get(path, {}).get((oid, mode))

    def inspect(self, phase, path, oid, mode, config, data=None):
        sig = signature(path, config)
        published = self.published_commit(path, oid, mode)
        if published:
            public_context, policy_changed = self.public_context(published)
            old = signature(path, public_context)
            if not policy_changed and old[:3] == sig[:3]:
                # Adding local paths can only suppress a Markdown repository
                # reference. A removed path can expose one and needs comparison.
                local = sig[3]
                if local is None:
                    return None
                pair = (old[3], local)
                if pair not in self.public_paths_retained:
                    self.public_paths_retained[pair] = old[3] <= local
                if self.public_paths_retained[pair]:
                    return None
        key = (path, oid, mode, sig[:3])
        for used, result in self.cache.get(key, ()):
            if all((name in config['localPaths']) == present for name, present in used.items()):
                return result
        if data is None:
            data = self.history.blob(oid)
        lookups = LocalPathLookups(config['localPaths'])
        result = self.timings.call(phase, text_rules, data, path, {**config, 'localPaths': lookups}, self.hashes)
        if published:
            # Keep only outcomes that the changed context introduces.
            rules, provenance, refs = result
            previous, declared, public_refs = self.timings.call(
                'history.public-context', text_rules, data, path, public_context, self.hashes)
            result = rules - previous, provenance and not declared, refs - public_refs
        self.cache.setdefault(key, []).append((lookups.used, result))
        return result
