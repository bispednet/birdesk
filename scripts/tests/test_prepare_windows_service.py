"""Pin, framework architecture, license and offline WinSW preparation checks."""
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import struct
import tempfile
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location('prepare_windows_service', Path(__file__).resolve().parents[1] / 'prepare_windows_service.py')
helper = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(helper)


def managed_pe(flags=1, machine=0x14C):
    data = bytearray(1024)
    data[:2] = b'MZ'
    struct.pack_into('<I', data, 0x3C, 128)
    data[128:132] = b'PE\x00\x00'
    struct.pack_into('<HH', data, 132, machine, 1)
    struct.pack_into('<H', data, 148, 224)
    struct.pack_into('<H', data, 152, 0x10B)
    struct.pack_into('<II', data, 152 + 96 + 14 * 8, 0x2000, 72)
    struct.pack_into('<IIII', data, 152 + 224 + 8, 512, 0x2000, 512, 512)
    struct.pack_into('<I', data, 512 + 16, flags)
    return bytes(data)


class WinSw(unittest.TestCase):
    def test_hash_and_size_pins_are_mandatory(self):
        data = managed_pe()
        spec = {'size_bytes': len(data), 'sha256': helper.digest(data)}
        helper.validate_wrapper(data, spec)
        with self.assertRaisesRegex(ValueError, 'SHA-256'):
            helper.validate_wrapper(data[:-1] + b'x', spec)
        with self.assertRaisesRegex(ValueError, 'SHA-256'):
            helper.validate_wrapper(data + b'x', spec)

    def test_managed_anycpu_required_and_native_or_forced_x86_rejected(self):
        for data in (managed_pe(flags=3), managed_pe(flags=0), managed_pe(machine=0x8664)):
            with self.subTest(data=helper.digest(data)), self.assertRaises(ValueError):
                helper.validate_wrapper(data, {'size_bytes': len(data), 'sha256': helper.digest(data)})

    def test_offline_preparation_validates_license_and_never_fetches(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            data = managed_pe()
            binary = root / 'official.exe'
            binary.write_bytes(data)
            license_path = root / 'LICENSE.txt'
            license_path.write_text('MIT fixture')
            spec = {'schema': 1, 'name': 'WinSW', 'version': '2.12.0', 'variant': 'NET461', 'target': 'AnyCPU-on-Windows-x64',
                    'runtime_requirement': '.NET Framework 4.8', 'size_bytes': len(data), 'sha256': helper.digest(data),
                    'url': 'https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW.NET461.exe',
                    'license': {'path': 'LICENSE.txt', 'sha256': helper.digest(license_path.read_bytes())}}
            spec_path = root / 'winsw.json'
            spec_path.write_text(json.dumps(spec))
            with patch.object(helper, 'urlopen', side_effect=AssertionError('unexpected network')):
                result = helper.prepare(root / 'cache', binary, spec_path)
                self.assertEqual(Path(result['path']).read_bytes(), data)
                # Cache corruption is rejected, never silently replaced or downgraded.
                Path(result['path']).write_bytes(b'changed')
                with self.assertRaises(ValueError):
                    helper.prepare(root / 'cache', None, spec_path)
                license_path.write_text('tampered license')
                with self.assertRaisesRegex(ValueError, 'license'):
                    helper.prepare(root / 'cache', binary, spec_path)


if __name__ == '__main__':
    unittest.main()
