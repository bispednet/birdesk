"""Import boundary tests: data preservation and rejection of hostile containers."""
import importlib.util
import json
import os
from pathlib import Path
import sqlite3
import stat
import tempfile
import unittest
import warnings
import zipfile

SPEC = importlib.util.spec_from_file_location("import_data", Path(__file__).resolve().parents[1] / "import_data.py")
importer = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(importer)


class ImportData(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.directory = Path(self.temporary.name)
        self.database = self.directory / "legacy.db"
        with sqlite3.connect(self.database) as connection:
            connection.executescript("""
                CREATE TABLE customers(id INTEGER PRIMARY KEY, name TEXT, unknown_field TEXT);
                CREATE TABLE repairs(id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id), pin TEXT, notes TEXT);
                CREATE TABLE shop_config(id INTEGER PRIMARY KEY, name TEXT);
                INSERT INTO customers VALUES(1, 'Synthetic customer', NULL);
                INSERT INTO repairs VALUES(1, 1, 'synthetic pin', 'Preserve every legacy field');
                INSERT INTO shop_config VALUES(1, 'Synthetic shop');
            """)
        self.original = self.database.read_bytes()
        self.archive = self.directory / "import.zip"
        importer.package_import(self.database, self.archive)

    def mutate(self, target, transform):
        with zipfile.ZipFile(self.archive) as source, zipfile.ZipFile(target, "w") as output:
            for name in source.namelist():
                output.writestr(name, transform(name, source.read(name)))

    def test_roundtrip_preserves_every_original_byte_and_private_permissions(self):
        target = self.directory / "new"
        extracted = importer.extract_import_archive(self.archive, target)
        self.assertEqual(extracted.read_bytes(), self.original)
        self.assertEqual(self.database.read_bytes(), self.original)
        self.assertEqual(importer.database_counts(extracted), {"customers": 1, "repairs": 1, "shop_config": 1})
        if os.name == "posix":
            self.assertEqual(extracted.stat().st_mode & 0o777, 0o600)
            self.assertEqual(target.stat().st_mode & 0o777, 0o700)
            self.assertEqual(self.archive.stat().st_mode & 0o777, 0o600)

    def test_existing_destination_and_archive_are_never_overwritten(self):
        target = self.directory / "existing"
        target.mkdir()
        sentinel = target / "smartassist.db"
        sentinel.write_bytes(b"existing operational database")
        with self.assertRaises(FileExistsError):
            importer.extract_import_archive(self.archive, target)
        self.assertEqual(sentinel.read_bytes(), b"existing operational database")
        original_zip = self.archive.read_bytes()
        with self.assertRaises(ValueError):
            importer.package_import(self.database, self.archive)
        self.assertEqual(original_zip, self.archive.read_bytes())

    def test_modified_database_and_wrong_counts_are_refused(self):
        for field in ("database", "tables"):
            with self.subTest(field=field):
                target = self.directory / (field + ".zip")
                def transform(name, content):
                    if field == "database" and name == "smartassist.db":
                        return content[:-1] + bytes([content[-1] ^ 1])
                    if field == "tables" and name == "manifest.json":
                        data = json.loads(content)
                        data["tables"]["customers"] = 999
                        return json.dumps(data).encode()
                    return content
                self.mutate(target, transform)
                with self.assertRaises(ValueError), importer.verified_import(target):
                    pass

    def test_traversal_extra_files_and_duplicate_names_are_refused(self):
        for name in ("../escaped.db", "C:/escaped.db", "secret.env", "smartassist.db"):
            with self.subTest(name=name):
                target = self.directory / "hostile.zip"
                target.write_bytes(self.archive.read_bytes())
                with warnings.catch_warnings(), zipfile.ZipFile(target, "a") as archive:
                    warnings.simplefilter("ignore", UserWarning)
                    archive.writestr(name, b"unexpected")
                with self.assertRaises(ValueError), importer.verified_import(target):
                    pass

    def test_symlink_database_is_refused(self):
        target = self.directory / "link.zip"
        with zipfile.ZipFile(self.archive) as source, zipfile.ZipFile(target, "w") as output:
            for name in source.namelist():
                info = zipfile.ZipInfo(name)
                info.create_system = 3
                info.external_attr = ((stat.S_IFLNK | 0o777) if name == "smartassist.db" else (stat.S_IFREG | 0o600)) << 16
                output.writestr(info, source.read(name))
        with self.assertRaises(ValueError), importer.verified_import(target):
            pass

    def test_live_wal_is_refused(self):
        Path(str(self.database) + "-wal").write_bytes(b"uncheckpointed transaction")
        with self.assertRaisesRegex(ValueError, "WAL"):
            importer.package_import(self.database, self.directory / "unsafe.zip")

    def test_temporary_database_is_removed_after_import_failure(self):
        temporary = None
        with self.assertRaises(RuntimeError):
            with importer.verified_import(self.archive) as (temporary, _):
                self.assertTrue(temporary.exists())
                raise RuntimeError("synthetic migration failure")
        self.assertFalse(temporary.exists())


if __name__ == "__main__":
    unittest.main()
