"""Exercise public reachability, redaction and complete intermediate blobs at the CLI."""
import json
from pathlib import Path
import secrets
import os
import unittest
import subprocess
import tempfile
from test_repo import ROOT, RepositoryFixture


class PublicDeltaTests(RepositoryFixture, unittest.TestCase):
    def test_deleted_secret(self):
        self.write('.gitignore', 'ignored.txt\n')
        self.write('.gitattributes', 'settings.txt -diff\n')
        self.commit()
        self.git('tag', '-a', 'published', '-m', 'already public')
        with tempfile.TemporaryDirectory() as scratch:
            public = Path(scratch) / 'public.git'
            subprocess.run(['git', 'clone', '-q', '--bare', str(self.repo), public], check=True)

            def inspect(code, *options):
                result = subprocess.run(['node', str(ROOT / 'scripts/publish-check.mjs'), '--repo', str(self.repo),
                                         *options], capture_output=True, text=True, timeout=30)
                self.assertEqual(result.returncode, code)
                return json.loads(result.stdout)

            base = ['--public-base', public.as_uri() + '#main']
            self.assertEqual(inspect(0, *base)['history']['commits'], 0)
            refused = inspect(2, '--public-base', self.repo.as_uri() + '#main')
            self.assertEqual(refused['findings'][0]['rule'], 'scan.public-base-rejected')
            value = 'ghp_' + secrets.token_hex(20)
            self.git('switch', '-qc', 'side')
            self.write('settings.txt', value)
            self.git('add', '.')
            self.git('commit', '-qm', 'temporary ' + value)
            middle = self.git('rev-parse', 'HEAD')
            blob = self.git('rev-parse', 'HEAD:settings.txt')
            self.git('tag', '-a', 'candidate', '-m', value)
            self.git('rm', '-q', 'settings.txt')
            removed = self.commit()
            self.git('switch', '-q', 'main')
            self.git('merge', '-q', '--no-ff', '-m', 'merge candidate', 'side')
            tip = self.git('rev-parse', 'HEAD')
            self.git('tag', '-a', 'outer', '-m', 'release', 'candidate')
            self.git('tag', '-d', 'candidate')
            self.assertEqual(self.git('status', '--porcelain'), '')
            staged = Path(scratch) / 'annotation'
            staged.write_text(f'object {tip}\ntype commit\ntag staged\n\n{value}\n')
            report = inspect(1, *base, '--annotation-file', str(staged))
            self.assertEqual(report['annotationInspection']['status'], 'FAIL')
            self.assertEqual(report['status'], 'FAIL')
            self.assertTrue(report['complete'])
            self.assertEqual(report['source']['commit'], tip)
            counts = report['history']
            self.assertEqual([counts[k] for k in ('commits', 'blobs', 'commitMessages', 'tagMessages')], [3, 1, 3, 3])
            self.assertEqual(set(counts['newlyPublicCommits']), {middle, removed, tip})
            hits = {f['path']: f for f in report['findings'] if f['rule'] == 'secret.provider-token'}
            self.assertEqual(set(hits), {'settings.txt', '@commit-message', '@tag-message'})
            self.assertEqual(hits['settings.txt']['blob'], blob)
            self.assertEqual(hits['settings.txt']['commits'], [middle])
            self.assertEqual(hits['@commit-message']['commits'], [middle])
            self.assertTrue(value not in json.dumps(report), 'report exposed the planted value')

            self.write('ignored.txt', value)
            (self.repo / 'working.link').symlink_to(value)
            working = {f['path'] for f in inspect(1, *base)['findings'] if f['scope'] == 'working-tree'}
            self.assertTrue({'working.link', 'ignored.txt'} <= working)
            (self.repo / 'working.link').unlink()
            # The whole-history door still sees deleted content without a public base.
            (self.repo / 'ignored.txt').unlink()
            # Git's configured diff marks settings.txt binary. Use an ordinary
            # tracked file here to exercise the original full-history contract.
            self.write('removed.txt', value)
            first = self.commit()
            self.git('rm', '-q', 'removed.txt')
            self.commit()
            report = inspect(1)
            self.assertTrue(any(f['path'] == 'removed.txt' and f['commit'] == first for f in report['findings']))
            self.assertTrue(value not in json.dumps(report), 'report exposed the planted value')

    def test_environment_value_cannot_be_waived(self):
        value = 'synthetic-environment-value-' + secrets.token_hex(12)
        self.write('settings.txt', 'TOKEN=' + value)
        self.commit()
        with tempfile.TemporaryDirectory() as directory:
            env = os.path.join(directory, 'synthetic.env')
            with open(env, 'w') as file:
                file.write('TOKEN=' + value)
            report = self.assert_fails('secret.env-match', env_file=env)
            self.assertTrue(report['guarantees']['environmentChecked'])
            self.assertNotIn(value, json.dumps(report))

        value = 'environment-' + secrets.token_hex(20)
        self.write('old.txt', value)
        self.git('add', '.')
        self.git('commit', '-qm', value)
        middle = self.git('rev-parse', 'HEAD')
        self.git('tag', '-a', 'history', '-m', value)
        self.git('rm', '-q', 'old.txt')
        self.commit()
        with tempfile.TemporaryDirectory() as scratch:
            public = Path(scratch) / 'public.git'
            subprocess.run(['git', 'clone', '-q', '--bare', str(self.repo), public], check=True)
            env = Path(scratch) / 'known.env'
            env.write_text('KNOWN=' + value)
            report = self.report(public_base=public.as_uri() + '#main', env_file=env)
            self.assertEqual(report['status'], 'FAIL')
            paths = {f['path'] for f in report['findings'] if f['rule'] == 'secret.env-match'}
            self.assertEqual(paths, {'@commit-message', '@tag-message', 'old.txt'})
            self.assertTrue(all(f['scope'] == 'pre-existing' for f in report['findings']))
            self.assertTrue(any(middle in f['commits'] for f in report['findings']))
            self.assertTrue(value not in json.dumps(report), 'report exposed the environment value')
            self.write('old.lfs', 'version https://git-lfs.github.com/spec/v1\n')
            self.commit()
            self.git('rm', '-q', 'old.lfs')
            self.commit()
            # Update only the private fixture's public branch, as a real remote.
            subprocess.run(['git', '-C', public, 'fetch', '-q', str(self.repo), 'main:main'], check=True)
            report = self.report(public_base=public.as_uri() + '#main')
            self.assertEqual(report['status'], 'INCOMPLETE')
            self.assertTrue(any(f['rule'] == 'scan.lfs-uninspected' for f in report['preExisting']))
