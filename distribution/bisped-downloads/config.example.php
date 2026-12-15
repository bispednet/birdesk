<?php
// SPDX-License-Identifier: MIT
// Copy OUTSIDE the web document root and set BISPED_DOWNLOADS_CONFIG to its absolute path.
// Store only the public key here. The private release signing key stays on the publisher machine.
declare(strict_types=1);

return [
    'storage_dir' => '/srv/bisped-downloads/releases',
    'public_key' => 'REPLACE_WITH_BASE64_ED25519_PUBLIC_KEY',
    // Enable only with the narrowly scoped rule in README.md, including the full query string.
    'cloudflare_cache' => false,
];
