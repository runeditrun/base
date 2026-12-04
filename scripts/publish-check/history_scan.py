"""Scan current files and full history using native Git and pinned Gitleaks."""
from pathlib import Path
import stat
from scan_timings import Timings
import staged_annotation
from git_history import History, InspectionError
from public_base import PublicBaseError
from gitleaks import executable
from hygiene_config import CONFIG, load_config
from github_refs import GitHubResolver
from destination import destination, INVALID
from env_values import load_hashes
from licenses import EXCEPTIONS, exceptions, license_rules, registry
from reviewed import REVIEWED, load_reviewed
from report import new_report, finish
from tree_scan import context, working_files
from public_hygiene import reference_rules
from copy_origins import CopyOrigins
from credential_assignments import Findings, AssignmentFinding
from third_party_notices import RULE as NOTICE, blob_id
from public_history import introductions, public_checks
from tree_delta import TreeDelta
from native_findings import inspect_files
from message_scan import inspect_messages


def public_lines(rules, public_oid, history):
    """The public base's lines at this path, read only when a SEC-3 finding needs them."""
    if public_oid is None or not any(isinstance(rule, AssignmentFinding) for rule in rules):
        return None
    return set(history.blob(public_oid).split(b'\n'))


def inherited(rule, data, lines):
    """A SEC-3 line whose exact bytes the public base already holds at this path is already published.
    The detector reports the line of the value itself (credential_assignments.mjs), so a new value never matches."""
    if not isinstance(rule, AssignmentFinding) or lines is None:
        return False
    held = data.split(b'\n')
    return rule.line <= len(held) and held[rule.line - 1] in lines


def scan(repo, ref='HEAD', public_base=None, env_file=None, project=None, repository=None, *, cache_dir=None, timeout=300, annotation_file=None):
    report = new_report(public_base is not None)
    timings = Timings(report)
    history = staged = None
    copy_origins = CopyOrigins()
    add = Findings(report, {}, frozenset()).add
    try:
        hashes = load_hashes(env_file)
        report['guarantees']['environmentChecked'] = env_file is not None
        binary = executable()
        history = timings.call('history.prepare', History, repo, ref, public_base)
        report['history']['hydration'] = history.hydration
        staged = staged_annotation.load(annotation_file, history.commit)
        report['source'] = dict(commit=history.commit, tree=history.commit_tree(history.commit).decode())
        report['publicBase'] = dict(ref=history.public_label, commit=history.public_commit) if public_base else None
        policy = history.selected(CONFIG)
        config = load_config(policy)
        reviewed_bytes = history.selected(REVIEWED)
        reviewed = load_reviewed(reviewed_bytes) if reviewed_bytes else {}
        add = Findings(report, reviewed, hashes, config['thirdPartyNotices']).add
        try:
            config['pendingDestination'] = destination(history, project, repository)
        except (ValueError, TypeError, UnicodeError):
            add(INVALID, 'edition.json', history.commit)
            config['pendingDestination'] = None
        recorded = registry() + exceptions(history.selected(EXCEPTIONS))
        public_entries = list(introductions(history)) if public_base else []
        delta = TreeDelta(history, config, policy, timings, hashes, public_entries)
        report['history']['preExistingCommits'] = sorted(history.public_commits)
        report['history']['newlyPublicCommits'] = [c for c in history.commits if c not in history.public_commits]
        seen_trees, seen_blobs = set(), set()
        entries_by_commit, contexts, locations = {}, {}, {}
        deferred = []
        release_license_good = not license_rules(history.selected('LICENSE'), recorded)
        # The selected release tree is an independent input even when a public
        # tag already reaches it or the working checkout is at a different ref.
        for commit in dict.fromkeys([*history.commits, history.commit]):
            entries = history.entries(commit)
            entries_by_commit[commit] = {e['path']: e for e in entries}
            tree = history.commit_tree(commit).decode()
            seen_trees.add(tree)
            published_tree = tree in history.public_root_trees and history.selected(CONFIG, commit) == policy
            scope = 'release-tree' if commit == history.commit else 'pre-existing' if commit in history.public_commits else 'newly-public'
            config_tree, invalid = timings.call('history.context', context, history, commit, config)
            if public_base or commit == history.commit:
                contexts[commit] = config_tree
            for path in invalid:
                add(INVALID if (project is not None or repository is not None) and path == 'edition.json' else 'scan.identity-invalid', path, commit, scope=scope)
            license_entry = entries_by_commit[commit].get('LICENSE')
            license_oid = license_entry['oid'] if license_entry and license_entry['mode'] in ('100644', '100755') else None
            for rule in license_rules(history.blob(license_oid) if license_oid else None, recorded):
                bucket = 'warnings' if rule == 'license.missing' and public_base and scope == 'newly-public' and release_license_good else None
                add(rule, 'LICENSE', commit, license_oid, scope, bucket)
            for entry in entries:
                path, oid = entry['path'], entry['oid']
                if entry['kind'] != 'blob':
                    add('scan.submodule-uninspected', path, commit, oid, scope)
                    continue
                if published_tree:
                    continue
                result = delta.inspect('history.text', path, oid, entry['mode'], config_tree)
                if result is None:
                    continue
                seen_blobs.add(oid)
                if public_base and not delta.published_commit(path, oid, entry['mode']):
                    locations.setdefault((path, oid), []).append(commit)
                rules, provenance, references = result
                lines = public_lines(rules, delta.tip_oids.get(path), history)
                for rule in rules:
                    rule_scope = 'pre-existing' if inherited(rule, history.blob(oid), lines) else scope
                    add(rule, path, commit, blob_id(history.blob(oid)) if rule == NOTICE else oid, rule_scope)
                if references:
                    deferred.append((references, path, commit, oid, scope))
                if provenance:
                    add('provenance.declared-source', path, commit, oid, scope)
        if public_base:
            def identity_rule(path):
                return INVALID if (project is not None or repository is not None) and path == 'edition.json' else 'scan.identity-invalid'
            for rule, path, commit, oid in timings.call('history.public', lambda: list(
                    public_checks(history, public_entries, hashes, identity_rule, report['history']))):
                add(rule, path, commit, oid, 'pre-existing')
        report['history'].update(commits=len(history.commits), trees=len(seen_trees), blobs=len(seen_blobs))
        selected_context = contexts[history.commit]
        selected_tree_public = report['source']['tree'] in history.public_root_trees
        working_paths = set()
        link_targets = {}
        for path, data in working_files(Path(history.repo)):
            working_paths.add(path)
            target = Path(history.repo) / path
            permissions = target.lstat().st_mode
            mode = '120000' if stat.S_ISLNK(permissions) else '100755' if permissions & 0o111 else '100644'
            # Compare actual bytes, including ignored files and files whose
            # index flags make git status omit working changes.
            entry = entries_by_commit[history.commit].get(path)
            selected_oid = entry['oid'] if entry and entry['kind'] == 'blob' else None
            actual_oid = blob_id(data, len(history.commit))
            oid = selected_oid if actual_oid == selected_oid else None
            if path == 'LICENSE':
                for rule in license_rules(data, recorded):
                    add(rule, path, history.commit, oid, 'working-tree')
            if selected_tree_public and oid and mode == entry['mode']:
                continue
            result = delta.inspect('working-tree.text', path, actual_oid, mode, selected_context, data)
            if result is None:
                continue
            if mode == '120000':
                link_targets[path] = data
            rules, _, references = result
            scope = 'working-tree'
            lines = public_lines(rules, delta.tip_oids.get(path), history)
            for rule in rules:
                # A notice names the exact bytes it matched, tracked or not.
                add(rule, path, history.commit, blob_id(data) if rule == NOTICE else oid, 'pre-existing' if inherited(rule, data, lines) else scope)
            if references:
                deferred.append((references, path, history.commit, oid, scope))
        if not (Path(history.repo) / 'LICENSE').is_file():
            add('license.missing', 'LICENSE', scope='working-tree')
        inspect_files(binary, history, delta, locations, entries_by_commit, working_paths, timings, timeout, copy_origins, add)
        inspect_messages(history, delta, working_paths, link_targets, entries_by_commit, contexts, binary, hashes,
                         report, staged, timings, timeout, add, deferred)
        states = timings.call('github.references', GitHubResolver().resolve_all,
                              {repository for references, *_ in deferred for repository, _, _ in references})
        for references, path, commit, oid, scope in deferred:
            for rule in reference_rules(references, states):
                add(rule, path, commit, oid, scope)
    except PublicBaseError:
        add('scan.public-base-rejected', '.')
    except InspectionError as error:
        if str(error).startswith('scan.'):
            add(str(error), '.')
        else:
            add('scan.history-incomplete', '.')
            report['findings'][-1]['reason'] = str(error)
    except (OSError, ValueError, TypeError, KeyError, UnicodeError):
        add('scan.configuration-incomplete', '.')
    finally:
        copy_origins.close()
        if history:
            history.close()
        timings.finish()
    finish(report)
    staged_annotation.summary(report, staged)
    return report
