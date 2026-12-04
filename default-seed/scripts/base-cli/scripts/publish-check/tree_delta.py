"""Decide which path, bytes and same-tree policy inputs the public tip already covers."""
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
    def __init__(self, history, config, timings, hashes):
        self.history, self.timings, self.hashes = history, timings, hashes
        self.cache = {}
        self.public_paths_retained = {}
        self.public = {}
        self.public_context = None
        self.policy_changed = False
        if history.public_commit:
            self.public = {e['path']: e for e in history.entries(history.public_commit) if e['kind'] == 'blob'}
            old_policy = self.public.get(CONFIG)
            old_bytes = history.blob(old_policy['oid']) if old_policy else None
            self.policy_changed = old_bytes != history.selected(CONFIG)
            old_config = {**config, **load_config(old_bytes)} if self.policy_changed else config
            self.public_context, _ = context(history, history.public_commit, old_config)

    def public_oid(self, path):
        entry = self.public.get(path)
        return entry['oid'] if entry else None

    def unchanged(self, path, oid, mode):
        entry = self.public.get(path)
        return entry is not None and (entry['oid'], entry['mode']) == (oid, mode)

    def inspect(self, phase, path, oid, mode, config, data=None):
        sig = signature(path, config)
        same = self.unchanged(path, oid, mode)
        if same:
            old = signature(path, self.public_context)
            if not self.policy_changed and old[:3] == sig[:3]:
                # Adding local paths can only suppress a Markdown repository
                # reference. A removed path can expose one and needs comparison.
                local = sig[3]
                if local is not None and local not in self.public_paths_retained:
                    self.public_paths_retained[local] = old[3] <= local
                if local is None or self.public_paths_retained[local]:
                    return None
        key = (path, oid, mode, sig[:3])
        for used, result in self.cache.get(key, ()):
            if all((name in config['localPaths']) == present for name, present in used.items()):
                return result
        if data is None:
            data = self.history.blob(oid)
        lookups = LocalPathLookups(config['localPaths'])
        result = self.timings.call(phase, text_rules, data, path, {**config, 'localPaths': lookups}, self.hashes)
        if same:
            # Keep only outcomes that the changed context introduces.
            rules, provenance, refs = result
            previous, declared, public_refs = self.timings.call(
                'history.public-context', text_rules, data, path, self.public_context, self.hashes)
            result = rules - previous, provenance and not declared, refs - public_refs
        if oid is not None:
            self.cache.setdefault(key, []).append((lookups.used, result))
        return result
