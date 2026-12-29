"""Public scanner journeys across native fragments in copy inventories."""
import hashlib
import json
import secrets
import subprocess
import unittest
from gitleaks import executable, inspect
from test_repo import ROOT, RepositoryFixture, generic_credential
from test_source_metadata import public_scan


class CopyDigestTests(RepositoryFixture, unittest.TestCase):
    def test_root_copy_adaptations_require_valid_inventory_and_proved_values(self):
        origin = RepositoryFixture()
        origin.setUp()
        self.addCleanup(origin.tearDown)
        name = 'src/credential-names.ts'
        upstream = b'export const enabled = false;\n'
        edition = b'export const enabled = true;\n'
        origin.write(name, upstream)
        revision = origin.commit()
        self.write(name, edition)
        digest = hashlib.sha256(upstream).hexdigest()
        copy = dict(path=name, originPath=name, revision=revision, files={name: digest},
                    modes={name: '100644'}, adapted={name: revision},
                    acknowledged={name: dict(sha256=hashlib.sha256(edition).hexdigest(), mode='100644')})
        inventory = dict(schemaVersion=1, copies=[copy])
        root = 'base-copies.json'

        def scan():
            return public_scan(self, base_origin=origin.repo)

        def assert_assignment(path):
            report = scan()
            self.assertEqual(report['status'], 'FAIL')
            self.assertTrue(any(f['path'] == path and f['rule'] == 'secret.assignment'
                                for f in report['findings']))

        valid = json.dumps(inventory, indent=2)
        self.write(root, valid)
        self.commit()
        self.assertEqual(scan()['status'], 'PASS')

        # Exercise the inventory the current authoring commands actually write.
        door = 'modules/agent-door/credential-names.ts'
        origin.write(door, upstream)
        origin.write('global/package.json', json.dumps(dict(version='1.2.3')))
        released = origin.commit()
        origin.git('tag', '-a', 'rer-v1.2.3', '-m', 'fixture')
        for args in [('record-base', name, door, released, '--base', str(origin.repo)), ('adapt-base', name)]:
            subprocess.run(['node', str(ROOT / 'edition-authoring/cli.mjs'), *args],
                           cwd=self.repo, check=True, capture_output=True)
        recorded = json.loads((self.repo / root).read_bytes())
        current, = recorded['copies']
        release = current['rerRelease']
        self.commit()
        self.assertEqual(scan()['status'], 'PASS')
        for case, invalid in [('unknown member', dict(release, extra=revision)),
                              ('wrong pin', dict(release, revision=revision)),
                              ('wrong version', dict(release, version='1.2.4')),
                              ('malformed', dict(release, version=['1.2.3']))]:
            with self.subTest(case=case):
                current['rerRelease'] = invalid
                self.write(root, json.dumps(recorded, indent=2))
                assert_assignment(root)
        self.write(root, valid)

        for other in ('metadata.json', 'nested/base-copies.json'):
            with self.subTest(path=other):
                self.write(other, valid)
                assert_assignment(other)
                (self.repo / other).unlink()

        for case, adapted in (('extra key', {name: revision, 'notes': revision}),
                              ('unproved revision', {name: secrets.token_hex(20)})):
            with self.subTest(case=case):
                invalid = dict(schemaVersion=1, copies=[{**copy, 'adapted': adapted}])
                self.write(root, json.dumps(invalid, indent=2))
                assert_assignment(root)

        provider_key = 'AK' + 'IA' + ''.join(secrets.choice('ABCDEFGHIJKLMNOPQRSTUVWXYZ234567') for _ in range(16))
        invalid = dict(schemaVersion=1, copies=[{**copy, 'adapted': {name: provider_key}}])
        self.write(root, json.dumps(invalid, indent=2))
        report = scan()
        self.assertEqual(report['status'], 'FAIL')
        self.assertTrue(any(f['path'] == root and f['rule'] == 'secret.provider-token' for f in report['findings']))

    def test_fragment_relative_columns_require_a_proved_copy_digest(self):
        name = 'vendor/base/synthetic-base-1/api-key.mjs'
        data = b'export const name = "synthetic-base-1";\n'
        digest = hashlib.sha256(data).hexdigest()
        self.write(name, data)
        adapted = 'vendor/base/synthetic-base-1/runtime.mjs'
        local = b'export const name = "synthetic-base-2";\n'
        self.write(adapted, local)
        revision = hashlib.sha1(b'synthetic-base-1').hexdigest()
        copy = dict(path='vendor/base', originPath='runtime', revision=revision,
                    files={name: digest, adapted: digest},
                    modes={name: '100644', adapted: '100644'}, adapted={adapted: revision},
                    acknowledged={adapted: dict(sha256=hashlib.sha256(local).hexdigest(), mode='100644')})
        record = dict(schemaVersion=1, padding='', copies=[copy])
        path = 'base-copies.json'

        def serialized():
            return json.dumps(record, indent=2)

        # Native directory fragments consume 100 KB plus at most 25 KB toward
        # a safe boundary. Start fragment two inside the key's physical line.
        record['padding'] = 'x' * (125_000 - serialized().encode().index(b'api-key.mjs'))
        self.write(path, serialized())
        self.commit()
        hits = inspect(executable(), 'dir', repo=str(self.repo), redact=False)
        hit, = (h for h in hits if h['RuleID'] == 'hex-api-key' and h['Secret'] == digest)
        line = serialized().splitlines()[hit['StartLine'] - 1].encode()
        self.assertGreater(line.index(hit['Match'].encode()), 0)
        self.assertEqual(hit['StartColumn'], 1)
        report = public_scan(self)
        self.assertEqual(report['status'], 'PASS', report['findings'])

        # Identical full matches on a minified line must not let a proved
        # pointer hide an unproved credential field beside it.
        record['padding'] = ''
        record['credentials'] = {name: digest}
        self.write(path, json.dumps(record, separators=(',', ':')))
        report = public_scan(self)
        self.assertEqual(report['status'], 'FAIL')
        self.assertTrue(any(f['path'] == path and f['rule'] == 'secret.assignment'
                            and f.get('scannerRule') == 'hex-api-key'
                            and 'working-tree' in f['scopes'] for f in report['findings']))
        del record['credentials']

        # A credential-shaped hex value on the very same copy-pointer line
        # has no matching preimage and must still fail, in history and today.
        credential = hashlib.sha256(b'synthetic-base-2-credential').hexdigest()
        copy['files'][name] = credential
        self.write(path, serialized())
        self.commit()
        report = public_scan(self)
        self.assertEqual(report['status'], 'FAIL')
        self.assertTrue(any(f['path'] == path and f['rule'] == 'secret.assignment'
                            and f.get('scannerRule') == 'hex-api-key'
                            and {'working-tree', 'release-tree'} <= set(f['scopes'])
                            for f in report['findings']))
        self.assertNotIn(credential, json.dumps(report))

    def test_mixed_directory_copy_proves_each_file_through_public_cli(self):
        files = {'vendor/base/runtime.mjs': b'export const enabled = true;\n',
                 'vendor/base/api-key.mjs': b'export const first = true;\n',
                 'vendor/base/token.mjs': b'export const second = true;\n'}
        for name, data in files.items():
            self.write(name, data)
        adapted = next(iter(files))
        local = b'export const enabled = false;\n'
        self.write(adapted, local)
        revision = secrets.token_hex(20)
        copy = dict(path='vendor/base', originPath='runtime', revision=revision,
                    files={name: hashlib.sha256(data).hexdigest() for name, data in files.items()},
                    modes={name: '100644' for name in files}, adapted={adapted: revision},
                    acknowledged={adapted: dict(sha256=hashlib.sha256(local).hexdigest(), mode='100644')})
        record = dict(schemaVersion=1, copies=[copy])
        inventory = 'base-copies.json'

        def save():
            self.write(inventory, json.dumps(record, indent=2))

        def fails(path):
            report = public_scan(self)
            self.assertEqual(report['status'], 'FAIL')
            self.assertTrue(any(f['path'] == path and f['rule'] == 'secret.assignment'
                                and 'working-tree' in f['scopes'] for f in report['findings']))

        save()
        self.commit()
        self.assertEqual(public_scan(self)['status'], 'PASS')
        # An adapted entry must neither discard earlier proofs nor prevent later ones.
        copy['files'] = dict(reversed(list(copy['files'].items())))
        save()
        self.assertEqual(public_scan(self)['status'], 'PASS')
        name = 'vendor/base/api-key.mjs'
        self.write(name, files[name].replace(b'true', b'True', 1))
        fails(inventory)
        self.write(name, files[name])
        digest = copy['files'][name]
        copy['files'][name] = secrets.token_hex(32)
        save()
        fails(inventory)
        copy['files'][name] = digest
        save()
        # Unlisted content and acknowledged adaptations still receive a full scan.
        extra = 'vendor/base/unlisted.mjs'
        credential = "const apiKey = '" + generic_credential() + "';\n"
        self.write(extra, credential)
        fails(extra)
        (self.repo / extra).unlink()
        self.write(adapted, credential)
        copy['acknowledged'][adapted]['sha256'] = hashlib.sha256(credential.encode()).hexdigest()
        save()
        fails(adapted)

    def test_multibyte_json_offsets_preserve_only_exact_identity_matches(self):
        files = {'vendor/base/api-key-one.mjs': b'export const first = true;\n',
                 'vendor/base/api-key-two.mjs': b'export const second = true;\n'}
        for path, data in files.items():
            self.write(path, data)
        revision = secrets.token_hex(20)
        digests = {path: hashlib.sha256(data).hexdigest() for path, data in files.items()}
        record = dict(schemaVersion=1, padding='é中🌍 "\\',
                      moduleCommits={'operator-auth': revision}, copies=[dict(
                          padding='naïve 🌱', path=path, originPath='runtime/' + path.rsplit('/', 1)[-1],
                          revision=revision, files={path: digest}, modes={path: '100644'})
                          for path, digest in digests.items()])
        path = 'base/PROVENANCE.json'
        for pretty in (True, False):
            with self.subTest(pretty=pretty):
                def serialized(value):
                    return json.dumps(value, ensure_ascii=False, indent=2 if pretty else None,
                                      separators=None if pretty else (',', ':'))
                self.write(path, serialized(record))
                self.commit()
                hits = inspect(executable(), 'dir', repo=str(self.repo), redact=False)
                # Real native matches must exercise both digest lengths. PASS
                # requires the JSON spans to land on their exact UTF-8 bytes.
                for value in (revision, *digests.values()):
                    self.assertTrue(any(h['RuleID'] in ('generic-api-key', 'hex-api-key')
                                        and h['Secret'] == value for h in hits))
                self.assertEqual(public_scan(self)['status'], 'PASS')
                self.write(path, serialized({**record, 'between': '雪🌍',
                                             'apiKey': next(iter(digests.values()))}))
                report = public_scan(self)
                self.assertEqual(report['status'], 'FAIL')
                self.assertTrue(any(f['path'] == path and f['rule'] == 'secret.assignment'
                                    and 'working-tree' in f['scopes'] for f in report['findings']))

    def test_partial_copy_digest_captures_keep_credentials_and_bad_preimages(self):
        name = 'vendor/base/operator-auth/accounts/schema/operator-auth.sql'
        data = b'create table operators(id);\n'
        digest = hashlib.sha256(data).hexdigest()
        self.write(name, data)
        record = dict(schemaVersion=1, padding='', copies=[dict(
            path=name, originPath='modules/operator-auth/accounts/schema/operator-auth.sql',
            revision=secrets.token_hex(20), files={name: digest}, modes={name: '100644'})])
        for path in ('base-copies.json', 'base/PROVENANCE.json', 'custom-copies.json'):
            for pretty in (True, False):
                with self.subTest(path=path, pretty=pretty):
                    def serialized():
                        return json.dumps(record, indent=2 if pretty else None,
                                          separators=None if pretty else (',', ':'))
                    record['padding'] = ''
                    # Gitleaks' first directory fragment ends inside this JSON
                    # value, as in Vector's inventory. The capture is real, not
                    # a manufactured native report or a pinned digest value.
                    offset = serialized().encode().index(digest.encode())
                    record['padding'] = 'x' * (125_000 - offset - 55)
                    self.write(path, serialized())
                    self.commit()
                    hits = inspect(executable(), 'dir', repo=str(self.repo), redact=False)
                    self.assertTrue(any(h['RuleID'] == 'generic-api-key'
                                        and 0 < len(h['Secret']) < len(digest)
                                        and h['Secret'] in digest for h in hits))
                    self.assertEqual(public_scan(self)['status'], 'PASS')
                    for key in (digest, generic_credential(), 'ghp_' + secrets.token_hex(20)):
                        self.write(path, serialized()[:-1] + ',"apiKey":' + json.dumps(key) + '}')
                        report = public_scan(self)
                        self.assertEqual(report['status'], 'FAIL')
                        self.assertTrue(any(f['path'] == path and f['rule'].startswith('secret.')
                                            and 'working-tree' in f['scopes'] for f in report['findings']))
                        self.assertNotIn(key, json.dumps(report))
                    self.write(path, serialized())
                    self.write(name, b'changed copy\n')
                    self.assertEqual(public_scan(self)['status'], 'FAIL')
                    self.write(name, data)
                    (self.repo / path).unlink()
                    self.commit()


if __name__ == '__main__':
    unittest.main()
