<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

namespace Bisped\Downloads\Tests;

use Bisped\Downloads\Envelope;
use stdClass;

require_once dirname(__DIR__) . '/src/Publisher.php';

/** Synthetic, deliberately non-executable test artifacts. Never production releases. */
final class Fixture
{
    public string $root;
    public string $public;
    public string $secret;
    public stdClass $release;
    public stdClass $source;
    public stdClass $payload;
    public string $binaryBytes = "SYNTHETIC TEST BYTES - NOT AN EXECUTABLE\n";
    public string $sourceBytes;

    public function __construct(string $root)
    {
        $this->root = $root;
        mkdir($root, 0700, true);
        mkdir($root . '/catalog', 0700);
        mkdir($root . '/input', 0700);
        $seed = random_bytes(SODIUM_CRYPTO_SIGN_SEEDBYTES);
        $pair = sodium_crypto_sign_seed_keypair($seed);
        $this->secret = sodium_crypto_sign_secretkey($pair);
        $this->public = base64_encode(sodium_crypto_sign_publickey($pair));
        file_put_contents($root . '/key', base64_encode($seed) . "\n");
        chmod($root . '/key', 0600);
        // A public source-protocol fixture; no real client or Authenticode attestation.
        self::sourceZip($root . '/source.zip');
        $this->sourceBytes = file_get_contents($root . '/source.zip');
        file_put_contents($root . '/input/client.exe', $this->binaryBytes);
        file_put_contents($root . '/catalog/client.exe', $this->binaryBytes);
        file_put_contents($root . '/catalog/source.zip', $this->sourceBytes);
        $this->source = (object) [
            'id' => 'source-' . hash('sha256', $this->sourceBytes),
            'file' => 'source.zip', 'sha256' => hash('sha256', $this->sourceBytes),
            'size_bytes' => strlen($this->sourceBytes), 'published_at' => '2025-01-02T03:04:05Z',
            'license' => 'AGPL-3.0',
        ];
        $this->release = (object) [
            'id' => 'windows-lite-x64-1.0.0', 'edition' => 'lite', 'version' => '1.0.0',
            'platform' => 'windows', 'architecture' => 'x86_64', 'file' => 'client.exe',
            'sha256' => hash('sha256', $this->binaryBytes), 'size_bytes' => strlen($this->binaryBytes),
            'published_at' => '2025-01-02T03:04:05.123456Z', 'code_signed' => true,
            'source_id' => $this->source->id,
        ];
        $this->payload = (object) ['schema' => 1, 'releases' => [$this->release], 'sources' => [$this->source]];
        $this->writeCatalog();
        $inputRelease = clone $this->release;
        unset($inputRelease->source_id);
        file_put_contents($root . '/input/manifest.json', Envelope::sign(
            (object) ['schema' => 1, 'releases' => [$inputRelease]], $this->secret
        ));
        $config = "<?php\nreturn " . var_export([
            'storage_dir' => $root . '/catalog', 'public_key' => $this->public,
        ], true) . ";\n";
        file_put_contents($root . '/config.php', $config);
        mkdir($root . '/accounts', 0700);
        $accountsConfig = "<?php\nreturn " . var_export([
            'db_path' => $root . '/accounts/accounts.sqlite3',
            'encryption_key_b64' => base64_encode(random_bytes(SODIUM_CRYPTO_AEAD_XCHACHA20POLY1305_IETF_KEYBYTES)),
            'public_origin' => 'https://rd.bisped.net',
            'google_client_id' => '',
            'google_client_secret' => '',
            'mail_from' => 'noreply@bisped.net',
            'smtp_url' => '',
            'smtp_user' => '',
            'smtp_pass' => '',
        ], true) . ";\n";
        file_put_contents($root . '/accounts.php', $accountsConfig);
    }

    public function writeCatalog(?stdClass $payload = null): void
    {
        file_put_contents($this->root . '/catalog/manifest.json', Envelope::sign($payload ?? $this->payload, $this->secret));
    }

    public function addEdition(string $edition): stdClass
    {
        $release = clone $this->release;
        $release->id = 'windows-' . $edition . '-x64-1.0.0';
        $release->edition = $edition;
        $release->file = $edition . '.exe';
        if ($edition === 'store') {
            $release->data_included = false;
            $release->code_signed = false;
            $release->channel = 'preview';
        }
        file_put_contents($this->root . '/catalog/' . $release->file, $this->binaryBytes);
        file_put_contents($this->root . '/input/' . $release->file, $this->binaryBytes);
        $this->payload->releases[] = $release;
        $this->writeCatalog();
        return $release;
    }

    public function options(): array
    {
        return ['release-manifest' => $this->root . '/input/manifest.json',
            'release-id' => $this->release->id, 'release-dir' => $this->root . '/input',
            'source-archive' => $this->root . '/source.zip', 'key-file' => $this->root . '/key',
            'output' => $this->root . '/output'];
    }

    public static function sourceZip(string $path, array $extra = [], array $private = [], ?callable $editManifest = null): void
    {
        $files = array_merge([
            'birdesk/LICENSE' => 'Synthetic fixture: actual product source has AGPL licensing.',
            'birdesk/README.md' => '# Synthetic test package',
            'birdesk/Cargo.toml' => "[workspace]\n",
            'birdesk/clients/native/Cargo.toml' => "[package]\nname=\"synthetic\"\n",
            'birdesk/docs/BUILD.md' => 'Synthetic fixture; no executable can be built.',
        ], $extra);
        $rows = [];
        $zip = new \ZipArchive();
        if ($zip->open($path, \ZipArchive::CREATE | \ZipArchive::OVERWRITE) !== true) {
            throw new \RuntimeException('cannot create test ZIP');
        }
        foreach ($files as $name => $bytes) {
            $zip->addFromString($name, $bytes);
            $rows[] = (object) ['path' => $name, 'size_bytes' => strlen($bytes), 'sha256' => hash('sha256', $bytes)];
        }
        $manifest = (object) ['schema' => 2, 'private_input_files' => $private, 'files' => $rows];
        if ($editManifest !== null) { $editManifest($manifest); }
        $zip->addFromString('birdesk/SOURCE_MANIFEST.json', json_encode($manifest, JSON_THROW_ON_ERROR));
        $zip->close();
    }
}
