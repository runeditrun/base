"""The publication CLI works against immutable objects without a checkout."""
import json
from pathlib import Path
import secrets
import subprocess
import tempfile
import unittest

from test_repo import ROOT, RepositoryFixture


class CommittedTreeTests(RepositoryFixture, unittest.TestCase):
    def test_delta_checks_changed_paths_and_untrusted_base_scans_full_history(self):
        unchanged = 'ghp_' + secrets.token_hex(20)
        self.write('design/baseline.txt', unchanged)
        self.write('design/rename-me.md', '# public note')
        self.write('design/original.txt', 'ghp_' + secrets.token_hex(20))
        self.write('.gitattributes', 'design/*.dat -diff\n')
        base = self.commit()

        added = 'ghp_' + secrets.token_hex(20)
        self.write('design/add with spaces.dat', added)
        local_path = Path(self.repo.anchor, 'Users', self.repo.name, 'private', 'work')
        self.write('design/rename-me.md', f'{local_path}\n')
        self.commit()
        self.git('mv', 'design/rename-me.md', 'design/new location.md')
        self.git('mv', 'design/original.txt', 'design/moved.txt')
        self.commit()
        (self.repo / 'design/add with spaces.dat').unlink()
        tip = self.commit()

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            remote, candidate = root / 'remote.git', root / 'candidate'
            self.git('clone', '--bare', '-q', '.', str(remote))
            self.git('--git-dir=' + str(remote), 'update-ref', 'refs/heads/main', tip)
            self.git('clone', '--no-checkout', '-q', '.', str(candidate))

            def scan(released):
                result = subprocess.run(
                    ['node', ROOT / 'scripts/publish-check.mjs', '--repo', candidate,
                     '--committed-tree', '--public-base', remote.as_uri() + '#main', '--released-base', released],
                    check=False, capture_output=True, text=True, timeout=45,
                )
                report = json.loads(result.stdout)
                self.assertEqual(result.returncode, 1, report)
                self.assertEqual(report['source']['commit'], tip)
                self.assertFalse((candidate / 'design').exists())
                self.assertNotIn(added, result.stdout)
                self.assertNotIn(unchanged, result.stdout)
                return report

            delta = scan(base)
            self.assertEqual(delta['publicBase']['commit'], base)
            findings = {(f['rule'], f['path']) for f in delta['findings']}
            self.assertIn(('secret.provider-token', 'design/add with spaces.dat'), findings)
            self.assertIn(('hygiene.local-path', 'design/new location.md'), findings)
            self.assertIn(('secret.provider-token', 'design/moved.txt'), findings)
            self.assertNotIn(('secret.provider-token', 'design/original.txt'), findings)
            self.assertNotIn(('secret.provider-token', 'design/baseline.txt'), findings)
            full = scan('0' * len(base))
            self.assertIsNone(full['publicBase'])
            self.assertTrue(any(f['path'] == 'design/baseline.txt' for f in full['findings']))
