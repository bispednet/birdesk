<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once dirname(__DIR__) . '/src/Publisher.php';

use Bisped\Downloads\CatalogException;
use Bisped\Downloads\Publisher;

$usage = <<<'HELP'
BISPED public download catalog publisher (PHP 8.2+, sodium, zip, 64-bit)

php tools/publish.php --release-manifest FILE --release-id ID --release-dir DIR 
  --source-archive PUBLIC_SOURCE_ZIP --key-file FILE --output DIRECTORY

Inputs: an already signed Lite release, its actual corresponding source archive,
and the existing base64 Ed25519 seed file. The signing key stays offline.
Output: immutable local files and an atomically replaced signed manifest.json.
No upload, remote execution, or Authenticode signing is performed by this tool.
HELP;

try {
    if ($argc === 2 && in_array($argv[1], ['--help', '-h'], true)) {
        fwrite(STDOUT, $usage . "\n");
        exit(0);
    }
    $allowed = ['release-manifest', 'release-id', 'release-dir', 'source-archive', 'key-file', 'output'];
    $options = [];
    for ($i = 1; $i < $argc; $i += 2) {
        $name = str_starts_with($argv[$i], '--') ? substr($argv[$i], 2) : '';
        if (!in_array($name, $allowed, true) || !isset($argv[$i + 1]) || isset($options[$name])) {
            throw new CatalogException('invalid_arguments');
        }
        $options[$name] = $argv[$i + 1];
    }
    fwrite(STDOUT, json_encode(Publisher::publish($options), JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES) . "\n");
} catch (Throwable $error) {
    $code = $error instanceof CatalogException ? $error->getMessage() : 'unexpected_error';
    fwrite(STDERR, 'Publication refused: ' . $code . "\n");
    exit(1);
}
