<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

namespace Bisped\Downloads;

require_once __DIR__ . '/Catalog.php';

final class Http
{
    public static function headers(): void
    {
        ini_set('display_errors', '0');
        header('Cache-Control: no-store, private');
        header('X-Content-Type-Options: nosniff');
        header('Referrer-Policy: no-referrer');
        header("Content-Security-Policy: default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'");
        header('Permissions-Policy: camera=(), microphone=(), geolocation=()');
        header('X-Frame-Options: SAMEORIGIN');
    }

    public static function language(): string
    {
        return ($_GET['lang'] ?? 'it') === 'en' ? 'en' : 'it';
    }

    public static function escape(string $value): string
    {
        return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    }

    public static function hasConsent(): bool
    {
        return ($_COOKIE['birdesk_consent'] ?? '') === '1';
    }

    public static function handleConsent(string $redirectBase): bool
    {
        if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') {
            return false;
        }
        $action = $_GET['consent'] ?? '';
        if ($action !== 'accept' && $action !== 'reset') {
            return false;
        }
        $isSecure = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
            || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
        setcookie('birdesk_consent', $action === 'accept' ? '1' : '', [
            'expires' => $action === 'accept' ? time() + 15552000 : time() - 3600,
            'path' => '/',
            'secure' => $isSecure,
            'httponly' => true,
            'samesite' => 'Lax',
        ]);
        $target = $redirectBase . (self::language() === 'en' ? '?lang=en' : '');
        header('Location: ' . $target, true, 303);
        return true;
    }

    public static function allowedMethod(): bool
    {
        if (!in_array($_SERVER['REQUEST_METHOD'] ?? 'GET', ['GET', 'HEAD'], true)) {
            header('Allow: GET, HEAD');
            self::error(405);
            return false;
        }
        return true;
    }

    public static function catalog(): Catalog
    {
        $configFile = getenv('BISPED_DOWNLOADS_CONFIG');
        if (!is_string($configFile) || !str_starts_with($configFile, DIRECTORY_SEPARATOR)) {
            throw new CatalogException('private_config_required');
        }
        $publicRoots = [dirname(__DIR__) . '/public'];
        if (!empty($_SERVER['DOCUMENT_ROOT'])) {
            $publicRoots[] = $_SERVER['DOCUMENT_ROOT'];
        }
        // Check the file before executing the trusted, server-owned PHP configuration.
        Files::read($configFile, 65536);
        $resolved = realpath($configFile);
        if ($resolved === false) {
            throw new CatalogException('private_config_required');
        }
        foreach ($publicRoots as $public) {
            Files::outside($resolved, $public);
        }
        $config = (static fn(string $path): mixed => require $path)($resolved);
        if (!is_array($config) || !isset($config['storage_dir'], $config['public_key'])
            || !is_string($config['storage_dir']) || !is_string($config['public_key'])) {
            throw new CatalogException('invalid_config');
        }
        $directory = Files::directory($config['storage_dir']);
        foreach ($publicRoots as $public) {
            Files::outside($directory, $public);
        }
        return new Catalog($directory, $config['public_key']);
    }

    public static function error(int $status, ?\Throwable $cause = null): void
    {
        if ($cause !== null) {
            $code = $cause instanceof CatalogException ? $cause->getMessage() : 'unexpected_error';
            error_log('BISPED downloads: ' . $code);
        }
        http_response_code($status);
        header('Content-Type: text/html; charset=utf-8');
        if ($status === 503) {
            header('Retry-After: 300');
        }
        if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'HEAD') {
            return;
        }
        $english = self::language() === 'en';
        $title = match ($status) {
            404 => $english ? 'Download not found' : 'Download non trovato',
            405 => $english ? 'Method not allowed' : 'Metodo non consentito',
            default => $english ? 'Downloads temporarily unavailable' : 'Download temporaneamente non disponibili',
        };
        $message = $english
            ? 'Please return to the download page or contact your BISPED technician.'
            : 'Torna alla pagina dei download oppure contatta il tuo tecnico BISPED.';
        $back = $english ? 'Return to downloads' : 'Torna ai download';
        $language = $english ? 'en' : 'it';
        echo '<!doctype html><html lang="' . $language . '"><head><meta charset="utf-8">'
            . '<meta name="viewport" content="width=device-width,initial-scale=1"><title>' . $title
            . ' · BISPED</title><link rel="stylesheet" href="assets/styles.css"></head><body>'
            . '<main class="shell"><p class="brand">BISPED <span>Assistenza</span></p><section class="card">'
            . '<h1>' . $title . '</h1><p>' . $message . '</p><a class="button" href="index.php?lang='
            . $language . '">' . $back . '</a></section></main></body></html>';
    }

    public static function size(int $bytes): string
    {
        if ($bytes >= 1048576) { return number_format($bytes / 1048576, 1, '.', '') . ' MB'; }
        if ($bytes >= 1024) { return number_format($bytes / 1024, 1, '.', '') . ' KB'; }
        return $bytes . ' B';
    }
}
