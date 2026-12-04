"""Scan candidate messages and path names, preserving their native hit locations."""
from assignment import is_assignment
from credential_assignments import text_rules
from gitleaks import inspect as secrets, rule as secret_rule
import staged_annotation
from tree_scan import environment_match


def inspect_messages(history, delta, working_paths, link_targets, entries_by_commit, contexts, binary, hashes,
                     report, staged, timings, timeout, add, deferred):
    selected_context = contexts[history.commit]
    messages, lines = [], []
    count = 1
    all_paths = dict.fromkeys(working_paths, history.commit)
    for commit, entries in entries_by_commit.items():
        for path in entries:
            all_paths.setdefault(path, commit)
    for path, commit in sorted(all_paths.items()):
        if path in delta.public:
            continue
        data = path.encode('utf-8', 'surrogateescape') + b'\n'
        messages.append(data)
        length = data.count(b'\n')
        scope = 'working-tree' if path in working_paths else 'pre-existing' if commit in history.public_commits else 'newly-public'
        lines.append((count, count + length, path, commit, scope))
        count += length
    # Gitleaks directory mode does not open symlinks. Their target text is
    # publishable working data even when the link points outside the checkout.
    for path, target in link_targets.items():
        data = target + b'\n'
        messages.append(data)
        length = data.count(b'\n')
        lines.append((count, count + length, path, history.commit, 'working-tree'))
        count += length
    for message_type, commit, data in staged_annotation.messages(history, staged, include_public=bool(hashes)):
        path = '@' + message_type + '-message'
        if ((message_type == 'commit' and commit in history.public_commits) or
                (message_type == 'tag' and commit in history.public_tags and not (staged and commit == staged['oid']))):
            if hashes and environment_match(data, hashes):
                add('secret.env-match', path, commit, scope='pre-existing')
            continue
        report['history']['tagMessages' if message_type == 'tag' else 'commitMessages'] += 1
        rules, _, references = timings.call('messages.text', text_rules, data, path, contexts.get(commit, selected_context), hashes,
                                          commit_message=message_type == 'commit')
        scope = 'pre-existing' if commit in history.public_commits or commit in history.public_tags else 'release-tree' if commit == history.commit else 'newly-public'
        for rule in rules:
            add(rule, path, commit, scope=scope)
        if references:
            deferred.append((references, path, commit, None, scope))
        messages.append(data + b'\n')
        length = (data + b'\n').count(b'\n')
        lines.append((count, count + length, path, commit, scope))
        count += length
    message_data = b''.join(messages)
    for hit in timings.call('gitleaks.messages', secrets, binary, 'stdin', data=message_data, timeout=timeout, redact=False):
        if not is_assignment(message_data, hit):
            continue
        line = hit.get('StartLine', 0)
        location = next(((p, c, s) for start, end, p, c, s in lines if start <= line < end), ('@message', None, 'newly-public'))
        add(secret_rule(hit['RuleID']), location[0], location[1], scope=location[2], scanner_rule=hit['RuleID'])
