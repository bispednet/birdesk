<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

require_once dirname(__DIR__) . '/bootstrap.php';
require_once \Bisped\Downloads\Http::appDir() . '/src/ApiAuth.php';

use Bisped\Downloads\AccountException;
use Bisped\Downloads\AccountsDb;
use Bisped\Downloads\ApiAuth;
use Bisped\Downloads\Http;

Http::apiHeaders();
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$action = is_string($_GET['action'] ?? null) ? trim($_GET['action']) : '';

try {
    if ($method === 'GET') {
        $ctx = ApiAuth::requireUser(false);
        $data = $ctx['db']->getAddressBook((string) $ctx['user']['id']);
        ApiAuth::json(200, ['ok' => true] + $data);
        return;
    }

    if ($method !== 'POST') {
        header('Allow: GET, POST');
        ApiAuth::json(405, ['ok' => false, 'error' => 'method_not_allowed']);
        return;
    }

    $ctx = ApiAuth::requireUser(true);
    $db = $ctx['db'];
    $uid = (string) $ctx['user']['id'];
    $body = ApiAuth::readJsonBody();

    if ($action === '' || $action === 'sync') {
        $groups = is_array($body['groups'] ?? null) ? $body['groups'] : [];
        $contacts = is_array($body['contacts'] ?? null) ? $body['contacts'] : [];
        $merged = $db->syncAddressBook($uid, $groups, $contacts);
        ApiAuth::json(200, ['ok' => true] + $merged);
        return;
    }

    $now = AccountsDb::nowIso();

    if ($action === 'save_group') {
        $id = trim((string) ($body['id'] ?? ''));
        if ($id === '') {
            $id = AccountsDb::uuidV4();
        }
        $name = AccountsDb::clip(trim((string) ($body['name'] ?? '')), 80);
        if ($name === '') {
            throw new AccountException('group_name_required');
        }
        $merged = $db->syncAddressBook($uid, [[
            'id' => $id,
            'name' => $name,
            'sort_order' => (int) ($body['sort_order'] ?? 0),
            'updated_at' => $now,
            'deleted_at' => '',
        ]], []);
        ApiAuth::json(200, ['ok' => true, 'saved_id' => $id] + $merged);
        return;
    }

    if ($action === 'delete_group') {
        $id = AccountsDb::validId((string) ($body['id'] ?? ''));
        $current = $db->getAddressBook($uid);
        $updatedContacts = [];
        foreach ($current['contacts'] as $c) {
            if ($c['group_id'] === $id && $c['deleted_at'] === '') {
                $c['group_id'] = '';
                $c['updated_at'] = $now;
                $updatedContacts[] = $c;
            }
        }
        $merged = $db->syncAddressBook($uid, [[
            'id' => $id,
            'name' => (string) ($body['name'] ?? 'Deleted'),
            'sort_order' => 0,
            'updated_at' => $now,
            'deleted_at' => $now,
        ]], $updatedContacts);
        ApiAuth::json(200, ['ok' => true] + $merged);
        return;
    }

    if ($action === 'save_contact') {
        $id = trim((string) ($body['id'] ?? ''));
        if ($id === '') {
            $id = AccountsDb::uuidV4();
        }
        $name = AccountsDb::clip(trim((string) ($body['name'] ?? '')), 100);
        $birdeskId = preg_replace('/\s+/', '', trim((string) ($body['birdesk_id'] ?? ''))) ?? '';
        if ($name === '' || $birdeskId === '') {
            throw new AccountException('contact_name_and_id_required');
        }
        $merged = $db->syncAddressBook($uid, [], [[
            'id' => $id,
            'group_id' => trim((string) ($body['group_id'] ?? '')),
            'name' => $name,
            'birdesk_id' => $birdeskId,
            'password' => (string) ($body['password'] ?? ''),
            'description' => (string) ($body['description'] ?? ''),
            'updated_at' => $now,
            'deleted_at' => '',
        ]]);
        ApiAuth::json(200, ['ok' => true, 'saved_id' => $id] + $merged);
        return;
    }

    if ($action === 'delete_contact') {
        $id = AccountsDb::validId((string) ($body['id'] ?? ''));
        $merged = $db->syncAddressBook($uid, [], [[
            'id' => $id,
            'group_id' => '',
            'name' => 'Deleted',
            'birdesk_id' => '0',
            'password' => '',
            'description' => '',
            'updated_at' => $now,
            'deleted_at' => $now,
        ]]);
        ApiAuth::json(200, ['ok' => true] + $merged);
        return;
    }

    ApiAuth::json(400, ['ok' => false, 'error' => 'unknown_action']);
} catch (AccountException $e) {
    ApiAuth::json(ApiAuth::errorStatus($e->getMessage()), ['ok' => false, 'error' => $e->getMessage()]);
} catch (Throwable $e) {
    error_log('BISPED api/addressbook: ' . $e->getMessage());
    ApiAuth::json(500, ['ok' => false, 'error' => 'server_error']);
}
