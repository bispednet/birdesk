<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);
if (PHP_SAPI !== 'cli' || $argc !== 2 || file_exists($argv[1])) { exit(2); }
require_once __DIR__ . '/Fixture.php';
$fixture = new \Bisped\Downloads\Tests\Fixture($argv[1]);
$technician = $fixture->addEdition('technician');
$store = $fixture->addEdition('store');
echo json_encode(['release_id' => $fixture->release->id, 'source_id' => $fixture->source->id,
    'technician_id' => $technician->id, 'store_id' => $store->id,
    'public_key' => $fixture->public], JSON_THROW_ON_ERROR) . "\n";
