<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { exit(2); }
require_once __DIR__ . '/Fixture.php';
require_once dirname(__DIR__) . '/src/GitHubMirror.php';
require_once dirname(__DIR__) . '/src/AccountsDb.php';
require_once dirname(__DIR__) . '/src/Mailer.php';

use Bisped\Downloads\AccountException;
use Bisped\Downloads\AccountsConfig;
use Bisped\Downloads\AccountsDb;
use Bisped\Downloads\Catalog;
use Bisped\Downloads\CatalogException;
use Bisped\Downloads\Envelope;
use Bisped\Downloads\Files;
use Bisped\Downloads\GitHubMirror;
use Bisped\Downloads\Mailer;
use Bisped\Downloads\Publisher;
use Bisped\Downloads\SourceArchive;
use Bisped\Downloads\Tests\Fixture;

$testRoot = sys_get_temp_dir() . '/bisped-php-tests-' . bin2hex(random_bytes(10));
$count = 0;
$failed = 0;

function check(bool $value, string $message = 'assertion failed'): void
{
    if (!$value) { throw new RuntimeException($message); }
}
function refuses(callable $action, string $code): void
{
    try { $action(); } catch (CatalogException $error) {
        check($error->getMessage() === $code, 'expected ' . $code . ', got ' . $error->getMessage());
        return;
    }
    throw new RuntimeException('expected rejection: ' . $code);
}
function test(string $name, callable $action): void
{
    global $count, $failed, $testRoot;
    $count++;
    try {
        $fixture = new Fixture($testRoot . '/' . $count);
        $action($fixture);
        fwrite(STDOUT, "PASS $name\n");
    } catch (Throwable $error) {
        $failed++;
        fwrite(STDERR, "FAIL $name: " . $error->getMessage() . "\n");
    }
}
function removeTree(string $directory): void
{
    if (is_dir($directory) && !is_link($directory)) {
        foreach (new FilesystemIterator($directory) as $entry) { removeTree($entry->getPathname()); }
        rmdir($directory);
    } elseif (file_exists($directory) || is_link($directory)) { unlink($directory); }
}

try {
    test('canonical JSON sorts objects, preserves arrays and UTF-8', function(): void {
        $object = json_decode('{"z":2,"array":[true,null,{"b":"/","a":"caffè"}],"a":"\u2028\u2029"}');
        check(Envelope::canonical($object) === '{"a":"' . "\u{2028}\u{2029}" . '","array":[true,null,{"a":"caffè","b":"/"}],"z":2}');
        refuses(fn() => Envelope::canonical(1.5), 'json_type');
    });
    test('valid signed catalog maps public binary and source', function(Fixture $f): void {
        $catalog = new Catalog($f->root . '/catalog', $f->public);
        check(count($catalog->releases()) === 1);
        $file = $catalog->open($f->release->id);
        check(stream_get_contents($file) === $f->binaryBytes);
        fclose($file);
        $file = $catalog->open($f->source->id);
        check(stream_get_contents($file) === $f->sourceBytes);
        fclose($file);
    });
    test('changed signed payload is rejected', function(Fixture $f): void {
        $path = $f->root . '/catalog/manifest.json';
        file_put_contents($path, str_replace('1.0.0', '9.0.0', file_get_contents($path)));
        refuses(fn() => new Catalog($f->root . '/catalog', $f->public), 'invalid_signature');
    });
    test('GitHub activation requires an immutable publication and reverified bytes', function(Fixture $f): void {
        $catalog = new Catalog($f->root . '/catalog', $f->public);
        $url = 'https://github.com/bispednet/birdesk/releases/download/v1.0.0/client.exe';
        $data = (object) [
            'tag_name' => 'v1.0.0', 'draft' => false, 'immutable' => true, 'prerelease' => false,
            'assets' => [(object) [
                'id' => 17, 'name' => 'client.exe', 'state' => 'uploaded', 'browser_download_url' => $url,
                'size' => strlen($f->binaryBytes), 'digest' => 'sha256:' . $f->release->sha256,
            ]],
        ];
        $download = static function(string $actual, callable $receive) use ($f, $url): void {
            check($actual === $url);
            foreach (str_split($f->binaryBytes, 7) as $chunk) { $receive($chunk); }
        };
        $index = GitHubMirror::verify($catalog, '1.0.0', $data, $download);
        file_put_contents($f->root . '/catalog/' . GitHubMirror::INDEX, $index);
        check(GitHubMirror::links($f->root . '/catalog', $catalog->releases()) === [$f->release->id => $url]);
        $mutable = clone $data;
        $mutable->immutable = false;
        refuses(fn() => GitHubMirror::verify($catalog, '1.0.0', $mutable, $download), 'expected_immutable_public_release');
        $prior = json_decode(GitHubMirror::verify($catalog, '1.0.0', $mutable, $download, true));
        check($prior->expires > time() && $prior->expires <= time() + 3600);
        $noDownload = static fn() => throw new RuntimeException('unexpected byte transfer');
        GitHubMirror::verify($catalog, '1.0.0', $mutable, $noDownload, false, $prior);
        $unavailable = static fn() => -1;
        refuses(fn() => GitHubMirror::verify($catalog, '1.0.0', $mutable, $noDownload, false, $prior, $unavailable),
            'github_download_unavailable');
        check(GitHubMirror::pause($prior, '1.0.1') === null);
        check(GitHubMirror::pause(json_decode($index), '1.0.0') === null);
        $paused = GitHubMirror::pause($prior, '1.0.0');
        $path = $f->root . '/catalog/' . GitHubMirror::INDEX;
        file_put_contents($path, $paused);
        check(GitHubMirror::links($f->root . '/catalog', $catalog->releases()) === []);
        $probe = static fn(string $actual): int => $actual === $url ? strlen($f->binaryBytes) : -1;
        $resumed = GitHubMirror::verify($catalog, '1.0.0', $mutable, $noDownload, false, json_decode($paused), $probe);
        file_put_contents($path, $resumed);
        check(GitHubMirror::links($f->root . '/catalog', $catalog->releases()) === [$f->release->id => $url]);
        $prior->assets[0]++;
        refuses(fn() => GitHubMirror::verify($catalog, '1.0.0', $mutable, $noDownload, false, $prior),
            'mirror_requires_full_verification');
        foreach (['prerelease' => true, 'draft' => true, 'tag_name' => 'v2.0.0'] as $k => $v) {
            $bad = clone $data;
            $bad->$k = $v;
            refuses(fn() => GitHubMirror::verify($catalog, '1.0.0', $bad, $download), 'expected_public_release');
        }
        foreach (['state' => 'new', 'size' => 1, 'digest' => '', 'browser_download_url' => 'https://example.invalid'] as $k => $v) {
            $bad = clone $data;
            $bad->assets[0] = clone $data->assets[0];
            $bad->assets[0]->$k = $v;
            refuses(fn() => GitHubMirror::verify($catalog, '1.0.0', $bad, $download), 'github_asset_mismatch');
        }
        foreach (['', str_repeat('!', strlen($f->binaryBytes))] as $body) {
            refuses(fn() => GitHubMirror::verify($catalog, '1.0.0', $data, fn($u, $send) => $send($body)),
                'github_download_mismatch');
        }
        refuses(fn() => GitHubMirror::verify($catalog, '1.0.0', $data, fn($u, $send) => $send($f->binaryBytes . '!')),
            'github_asset_oversized');
        refuses(fn() => GitHubMirror::apiUrl('1.0.0/other'), 'invalid_mirror_version');
    });
    test('malformed key and non-canonical base64 are rejected', function(Fixture $f): void {
        refuses(fn() => new Catalog($f->root . '/catalog', $f->public . "\n"), 'invalid_key_or_signature');
        refuses(fn() => Envelope::base64(base64_encode('short'), 32), 'invalid_key_or_signature');
    });
    test('catalog size is bounded before parsing', function(Fixture $f): void {
        file_put_contents($f->root . '/catalog/manifest.json', str_repeat('x', Envelope::MAX_BYTES + 1));
        refuses(fn() => new Catalog($f->root . '/catalog', $f->public), 'file_too_large_or_unreadable');
    });
    test('missing corresponding source is rejected', function(Fixture $f): void {
        $f->payload->sources = [];
        $f->writeCatalog();
        refuses(fn() => new Catalog($f->root . '/catalog', $f->public), 'corresponding_source_required');
    });
    test('Lite, Technician and clean Store are independently downloadable', function(Fixture $f): void {
        $technician = $f->addEdition('technician');
        $store = $f->addEdition('store');
        $catalog = new Catalog($f->root . '/catalog', $f->public);
        check(count($catalog->releases()) === 3);
        foreach ([$f->release, $technician, $store] as $release) {
            $file = $catalog->open($release->id);
            check(stream_get_contents($file) === $f->binaryBytes);
            fclose($file);
        }
        refuses(fn() => $catalog->open('unregistered-technician'), 'artifact_not_found');
    });
    test('Optional server download stays outside the workstation feed and checks its own digest', function(Fixture $f): void {
        $store = $f->addEdition('store');
        $store->version = '2.0.0-rc.1';
        $store->id = 'windows-store-x64-2.0.0-rc.1-preview';
        $id = 'windows-server-x64-2.0.0-rc.1-preview';
        $setup = (object) ['file' => 'BirdeskServer-Setup-2.0.0-rc.1-windows-x64.exe',
            'sha256' => hash('sha256', 'test'), 'size_bytes' => 4];
        $store->server_setup = $setup;
        $path = $f->root . '/catalog/' . $setup->file;
        file_put_contents($path, 'test');
        $f->writeCatalog();
        check((new Catalog($f->root . '/catalog', $f->public))->artifact($id) === null);
        $store->code_signed = true;
        $f->writeCatalog();
        $catalog = new Catalog($f->root . '/catalog', $f->public);
        check(count($catalog->releases()) === 2);
        $handle = $catalog->open($id);
        check(stream_get_contents($handle) === 'test');
        fclose($handle);
        file_put_contents($path, 'oops');
        refuses(fn() => $catalog->open($id), 'artifact_hash_mismatch');
        $setup->file = '../server.exe';
        $f->writeCatalog();
        check((new Catalog($f->root . '/catalog', $f->public))->artifact($id) === null);
    });
    test('Store with data or without a no-data attestation is rejected', function(Fixture $f): void {
        $store = $f->addEdition('store');
        $store->data_included = true;
        refuses(fn() => Catalog::validateArtifact($store, false), 'invalid_public_release');
        unset($store->data_included);
        refuses(fn() => Catalog::validateArtifact($store, false), 'invalid_public_release');
    });
    test('unsigned builds require explicit preview channel', function(Fixture $f): void {
        $release = clone $f->release;
        $release->code_signed = false;
        refuses(fn() => Catalog::validateArtifact($release, false), 'invalid_public_release');
        $release->channel = 'preview';
        Catalog::validateArtifact($release, false);
        $release->channel = 'stable';
        refuses(fn() => Catalog::validateArtifact($release, false), 'invalid_public_release');
        $release->channel = 'anything';
        refuses(fn() => Catalog::validateArtifact($release, false), 'invalid_public_release');
    });
    test('path traversal, percent escapes and executable PHP names are rejected', function(): void {
        foreach (['../client.exe', '/client.exe', '..\\client.exe', 'client%2eexe', 'client:evil.exe', 'x..exe'] as $name) {
            refuses(fn() => Files::name($name), 'invalid_filename');
        }
        refuses(fn() => Files::name('client.php'), 'invalid_file_type');
    });
    test('symlink artifact and manifest are rejected', function(Fixture $f): void {
        unlink($f->root . '/catalog/client.exe');
        symlink($f->root . '/input/client.exe', $f->root . '/catalog/client.exe');
        refuses(fn() => new Catalog($f->root . '/catalog', $f->public), 'regular_file_required');
        unlink($f->root . '/catalog/manifest.json');
        symlink($f->root . '/input/manifest.json', $f->root . '/catalog/manifest.json');
        refuses(fn() => new Catalog($f->root . '/catalog', $f->public), 'regular_file_required');
    });
    test('artifact mutation after catalog loading is detected before streaming', function(Fixture $f): void {
        $catalog = new Catalog($f->root . '/catalog', $f->public);
        file_put_contents($f->root . '/catalog/client.exe', str_repeat('X', strlen($f->binaryBytes)));
        refuses(fn() => $catalog->open($f->release->id), 'artifact_hash_mismatch');
    });
    test('artifact replacement with symlink after loading is rejected', function(Fixture $f): void {
        $catalog = new Catalog($f->root . '/catalog', $f->public);
        unlink($f->root . '/catalog/client.exe');
        symlink($f->root . '/input/client.exe', $f->root . '/catalog/client.exe');
        refuses(fn() => $catalog->open($f->release->id), 'regular_file_required');
    });
    test('wrong size and cross-kind duplicate IDs are rejected', function(Fixture $f): void {
        $f->release->size_bytes++;
        $f->writeCatalog();
        refuses(fn() => new Catalog($f->root . '/catalog', $f->public), 'artifact_size_mismatch');
        $f->release->size_bytes--;
        $f->release->id = $f->source->id;
        $f->writeCatalog();
        refuses(fn() => new Catalog($f->root . '/catalog', $f->public), 'duplicate_artifact');
    });
    test('unsigned attestation, markup version and future date are rejected', function(Fixture $f): void {
        $release = clone $f->release;
        $release->code_signed = false;
        refuses(fn() => Catalog::validateArtifact($release, false), 'invalid_public_release');
        $release->code_signed = true;
        $release->version = '1.0<script>';
        refuses(fn() => Catalog::validateArtifact($release, false), 'invalid_public_release');
        $release->version = '1.0.0';
        $release->published_at = '2999-01-01T00:00:00Z';
        refuses(fn() => Catalog::validateArtifact($release, false), 'invalid_publication_date');
        $release->published_at = '2025-02-31T00:00:00Z';
        refuses(fn() => Catalog::validateArtifact($release, false), 'invalid_publication_date');
    });
    test('public webroot cannot hold private configuration/storage', function(Fixture $f): void {
        refuses(fn() => Files::outside($f->root . '/catalog', $f->root), 'private_path_in_webroot');
        Files::outside($f->root . '/catalog', $f->root . '/input');
    });
    test('publisher creates a usable catalog and is idempotent', function(Fixture $f): void {
        $result = Publisher::publish($f->options());
        check($result['ok'] && !$result['unchanged']);
        $catalog = new Catalog($f->root . '/output', $f->public);
        check($catalog->artifact($f->source->id) !== null);
        $before = file_get_contents($f->root . '/output/manifest.json');
        $result = Publisher::publish($f->options());
        check($result['unchanged']);
        check($before === file_get_contents($f->root . '/output/manifest.json'));
    });
    test('publisher rejects unrecognized products and wrong signing keys', function(Fixture $f): void {
        $options = $f->options();
        file_put_contents($f->root . '/key', base64_encode(random_bytes(32)));
        refuses(fn() => Publisher::publish($options), 'invalid_signature');
        file_put_contents($f->root . '/key', base64_encode(substr($f->secret, 0, 32)));
        $f->release->edition = 'unrecognized-product';
        file_put_contents($options['release-manifest'], Envelope::sign((object) ['schema' => 1, 'releases' => [$f->release]], $f->secret));
        refuses(fn() => Publisher::publish($options), 'invalid_public_release');
    });
    test('publisher merges Technician and preview Store with corresponding sources', function(Fixture $f): void {
        Publisher::publish($f->options());
        foreach (['technician', 'store'] as $edition) {
            $release = $f->addEdition($edition);
            $options = $f->options();
            $options['release-id'] = $release->id;
            file_put_contents($options['release-manifest'], Envelope::sign(
                (object) ['schema' => 1, 'releases' => [$release]], $f->secret));
            Publisher::publish($options);
        }
        $catalog = new Catalog($f->root . '/output', $f->public);
        check(count($catalog->releases()) === 3);
    });
    test('publisher rejects world-readable signing keys', function(Fixture $f): void {
        chmod($f->root . '/key', 0644);
        clearstatcache();
        refuses(fn() => Publisher::publish($f->options()), 'private_key_permissions_require_0600');
    });
    test('publisher refuses changed input artifacts and non-archives', function(Fixture $f): void {
        file_put_contents($f->root . '/input/client.exe', str_repeat('!', strlen($f->binaryBytes)));
        refuses(fn() => Publisher::publish($f->options()), 'artifact_hash_mismatch');
        file_put_contents($f->root . '/input/client.exe', $f->binaryBytes);
        file_put_contents($f->root . '/source.zip', 'not an archive');
        refuses(fn() => Publisher::publish($f->options()), 'invalid_source_zip');
    });
    test('publisher refuses conflicting names before replacing catalog', function(Fixture $f): void {
        Publisher::publish($f->options());
        $path = $f->root . '/output/manifest.json';
        $before = file_get_contents($path);
        $f->release->version = '2.0.0';
        file_put_contents($f->root . '/input/manifest.json', Envelope::sign((object) ['schema' => 1, 'releases' => [$f->release]], $f->secret));
        refuses(fn() => Publisher::publish($f->options()), 'release_id_already_used');
        check($before === file_get_contents($path));
    });
    test('publisher refuses a concurrent writer', function(Fixture $f): void {
        mkdir($f->root . '/output');
        $lock = fopen($f->root . '/output/publish.lock', 'c');
        flock($lock, LOCK_EX);
        try { refuses(fn() => Publisher::publish($f->options()), 'publisher_busy'); }
        finally { fclose($lock); }
        check(!file_exists($f->root . '/output/manifest.json'));
    });
    test('publisher rejects data ZIP without a public source manifest', function(Fixture $f): void {
        $zip = new ZipArchive();
        $zip->open($f->root . '/source.zip', ZipArchive::CREATE | ZipArchive::OVERWRITE);
        $zip->addFromString('data/clients.db', 'synthetic private data');
        $zip->addFromString('manifest.json', '{}');
        $zip->close();
        refuses(fn() => Publisher::publish($f->options()), 'invalid_source_path');
        check(!file_exists($f->root . '/output/manifest.json'));
    });
    test('public source manifest must explicitly declare no private inputs', function(Fixture $f): void {
        Fixture::sourceZip($f->root . '/source.zip', [], ['customer-data.zip']);
        refuses(fn() => SourceArchive::validate($f->root . '/source.zip'), 'public_source_manifest_required');
        Fixture::sourceZip($f->root . '/source.zip', [], [], static function(stdClass $manifest): void {
            unset($manifest->private_input_files);
        });
        refuses(fn() => SourceArchive::validate($f->root . '/source.zip'), 'public_source_manifest_required');
    });
    test('source manifest members and their SHA256 are verified', function(Fixture $f): void {
        Fixture::sourceZip($f->root . '/source.zip', [], [], static function(stdClass $manifest): void {
            $manifest->files[0]->sha256 = str_repeat('0', 64);
        });
        refuses(fn() => SourceArchive::validate($f->root . '/source.zip'), 'source_member_hash_mismatch');
        Fixture::sourceZip($f->root . '/source.zip', [], [], static function(stdClass $manifest): void {
            array_pop($manifest->files);
        });
        refuses(fn() => SourceArchive::validate($f->root . '/source.zip'), 'public_source_manifest_required');
    });
    test('private database and source archive traversal are rejected', function(Fixture $f): void {
        Fixture::sourceZip($f->root . '/source.zip', ['birdesk/customer.db' => 'private fixture']);
        refuses(fn() => SourceArchive::validate($f->root . '/source.zip'), 'private_data_not_public_source');
        Fixture::sourceZip($f->root . '/source.zip', ['birdesk/../customer.txt' => 'private fixture']);
        refuses(fn() => SourceArchive::validate($f->root . '/source.zip'), 'invalid_source_path');
    });
    test('source filenames cannot collide on Windows', function(Fixture $f): void {
        Fixture::sourceZip($f->root . '/source.zip', ['birdesk/readme.md' => 'case collision']);
        refuses(fn() => SourceArchive::validate($f->root . '/source.zip'), 'duplicate_source_member');
    });
    test('accounts DB registers, encrypts contact secrets, syncs LWW, and deletes cleanly', function(Fixture $f): void {
        putenv('BISPED_ACCOUNTS_CONFIG=' . $f->root . '/accounts.php');
        $cfg = AccountsConfig::load();
        $db = new AccountsDb($cfg);
        $user = $db->registerEmailUser('tech@bisped.net', 'Str0ngPass!', 'Tecnico Test');
        $auth = $db->authenticateEmailUser('tech@bisped.net', 'Str0ngPass!');
        check($auth['id'] === $user['id']);
        $tok = $db->createApiToken($user['id'], 'Technician PC');
        $tokenUser = $db->validateApiToken($tok['raw_token']);
        check($tokenUser !== null && $tokenUser['email'] === 'tech@bisped.net');

        $t1 = '2026-12-10T10:00:00.000000Z';
        $t2 = '2026-12-11T10:00:00.000000Z';
        $merged1 = $db->syncAddressBook($user['id'], [
            ['id' => 'grp-1', 'name' => 'Negozio', 'sort_order' => 1, 'updated_at' => $t1],
        ], [
            ['id' => 'cnt-1', 'group_id' => 'grp-1', 'name' => 'PC-Cassa', 'birdesk_id' => '123456789', 'password' => 'Secret99!', 'description' => 'Cassa', 'updated_at' => $t1],
        ]);
        check(count($merged1['groups']) === 1 && $merged1['contacts'][0]['password'] === 'Secret99!');

        // Stale update must not overwrite newer entry, newer update must win.
        $merged2 = $db->syncAddressBook($user['id'], [], [
            ['id' => 'cnt-1', 'group_id' => 'grp-1', 'name' => 'PC-Old', 'birdesk_id' => '123456789', 'password' => 'OldPass', 'description' => '', 'updated_at' => '2026-12-09T10:00:00.000000Z'],
        ]);
        check($merged2['contacts'][0]['name'] === 'PC-Cassa');

        $merged3 = $db->syncAddressBook($user['id'], [], [
            ['id' => 'cnt-1', 'group_id' => 'grp-1', 'name' => 'PC-Cassa-2', 'birdesk_id' => '123456789', 'password' => 'NewSecret88!', 'description' => 'Aggiornato', 'updated_at' => $t2],
        ]);
        check($merged3['contacts'][0]['name'] === 'PC-Cassa-2');
        check($merged3['contacts'][0]['password'] === 'NewSecret88!');

        // Two distinct users must be able to sync the same client UUIDs independently.
        $user2 = $db->registerEmailUser('other@bisped.net', 'Str0ngPass2!', 'Altro Tecnico');
        $otherMerged = $db->syncAddressBook($user2['id'], [
            ['id' => 'grp-1', 'name' => 'Esterno', 'sort_order' => 1, 'updated_at' => $t2],
        ], [
            ['id' => 'cnt-1', 'group_id' => 'grp-1', 'name' => 'Altro-PC', 'birdesk_id' => '987654321', 'password' => 'Other77!', 'description' => '', 'updated_at' => $t2],
        ]);
        check($otherMerged['contacts'][0]['name'] === 'Altro-PC');
        check($db->getAddressBook($user['id'])['contacts'][0]['name'] === 'PC-Cassa-2');

        // Raw SQLite row must never hold plaintext contact password.
        $rawPdo = new PDO('sqlite:' . $cfg->dbPath);
        $rawEnc = (string) $rawPdo->query('SELECT password_enc FROM address_contacts WHERE id = "cnt-1" AND user_id = "' . $user['id'] . '"')->fetchColumn();
        check($rawEnc !== '' && !str_contains($rawEnc, 'NewSecret88!') && str_starts_with($rawEnc, 'v1:'));

        (new Mailer($cfg, $db))->notifyUser($user, 'login', 'it');
        check(count($db->listNotifications($user['id'])) === 1);

        $db->deleteUser($user2['id']);
        $db->deleteUser($user['id']);
        check($db->findUserByEmail('tech@bisped.net') === null);
        check($db->validateApiToken($tok['raw_token']) === null);
        putenv('BISPED_ACCOUNTS_CONFIG');
    });
} finally {
    removeTree($testRoot);
}
fwrite(STDOUT, "$count tests, $failed failures\n");
exit($failed === 0 ? 0 : 1);
