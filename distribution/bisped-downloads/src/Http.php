<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

namespace Bisped\Downloads;

require_once __DIR__ . '/Catalog.php';

final class Http
{
    public static function companyRegistration(string $lang): string
    {
        return ($lang === 'en' ? 'VAT ID' : 'P. IVA') . ' IT01560250498 · REA LI-138175';
    }

    public static function appDir(): string
    {
        return dirname(__DIR__);
    }

    public static function headers(): void
    {
        ini_set('display_errors', '0');
        header('Cache-Control: no-store, private, no-transform');
        header('X-Content-Type-Options: nosniff');
        header('Referrer-Policy: no-referrer');
        header("Content-Security-Policy: default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'");
        header('Permissions-Policy: camera=(), microphone=(), geolocation=()');
        header('X-Frame-Options: SAMEORIGIN');
    }

    public static function portalHeaders(): void
    {
        ini_set('display_errors', '0');
        header('Cache-Control: no-store, private, no-transform');
        header('X-Content-Type-Options: nosniff');
        header('Referrer-Policy: no-referrer');
        header("Content-Security-Policy: default-src 'none'; style-src 'self'; img-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self' https://accounts.google.com; frame-ancestors 'self'");
        header('Permissions-Policy: camera=(), microphone=(), geolocation=()');
        header('X-Frame-Options: SAMEORIGIN');
    }

    public static function apiHeaders(): void
    {
        ini_set('display_errors', '0');
        header('Cache-Control: no-store, private, no-transform');
        header('X-Content-Type-Options: nosniff');
        header('Referrer-Policy: no-referrer');
        header('Content-Type: application/json; charset=utf-8');
    }

    public static function setSessionCookie(string $rawToken, bool $clear = false): void
    {
        self::setTechnicalCookie('birdesk_session', $clear ? '' : $rawToken, $clear, $clear ? 0 : 1209600);
    }

    /** @return ?array{user:array<string,mixed>, csrf_token:string} */
    public static function currentSessionUser(): ?array
    {
        $rawToken = $_COOKIE['birdesk_session'] ?? '';
        if (!is_string($rawToken) || $rawToken === '') {
            return null;
        }
        try {
            require_once __DIR__ . '/AccountsDb.php';
            $db = new AccountsDb(AccountsConfig::load());
            return $db->validateWebSession($rawToken);
        } catch (\Throwable) {
            return null;
        }
    }

    public static function language(): string
    {
        return ($_GET['lang'] ?? 'it') === 'en' ? 'en' : 'it';
    }

    public static function escape(string $value): string
    {
        return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    }

    public static function theme(): string
    {
        $theme = $_COOKIE['birdesk_theme'] ?? 'system';
        return in_array($theme, ['dark', 'light'], true) ? $theme : 'system';
    }

    public static function handleTheme(string $redirectBase): bool
    {
        if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') {
            return false;
        }
        $action = $_GET['theme'] ?? '';
        if (!in_array($action, ['dark', 'light', 'system'], true)) {
            return false;
        }
        self::setTechnicalCookie('birdesk_theme', $action === 'system' ? '' : $action, $action === 'system');
        $separator = str_contains($redirectBase, '?') ? '&' : '?';
        $target = $redirectBase . (self::language() === 'en' ? $separator . 'lang=en' : '');
        header('Location: ' . $target, true, 303);
        return true;
    }

    private static function setTechnicalCookie(string $name, string $value, bool $clear, int $ttlSeconds = 15552000): void
    {
        $isSecure = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
            || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
        setcookie($name, $value, [
            'expires' => $clear ? time() - 3600 : time() + $ttlSeconds,
            'path' => '/',
            'secure' => $isSecure,
            'httponly' => true,
            'samesite' => 'Lax',
        ]);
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

    /** @return array{storage_dir:string,public_key:string,cloudflare_cache:bool} */
    public static function config(): array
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
        return [
            'storage_dir' => $directory,
            'public_key' => $config['public_key'],
            'cloudflare_cache' => ($config['cloudflare_cache'] ?? false) === true,
        ];
    }

    public static function catalog(?array $config = null): Catalog
    {
        $config ??= self::config();
        return new Catalog($config['storage_dir'], $config['public_key']);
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
        $message = $status === 503
            ? ($english ? 'Try again in a few minutes.' : 'Riprova tra qualche minuto.')
            : ($english ? 'Choose a file from the download page.' : 'Scegli un file dalla pagina dei download.');
        $back = $english ? 'Return to downloads' : 'Torna ai download';
        $language = $english ? 'en' : 'it';
        echo '<!doctype html><html lang="' . $language . '"><head><meta charset="utf-8">'
            . '<meta name="viewport" content="width=device-width,initial-scale=1"><title>' . $title
            . ' · BISPED</title><link rel="stylesheet" href="assets/styles.css"></head><body>'
            . '<main class="shell"><p class="brand">Birdesk</p><section class="card">'
            . '<h1>' . $title . '</h1><p>' . $message . '</p><a class="button" href="index.php?lang='
            . $language . '#downloads">' . $back . '</a></section></main></body></html>';
    }

    public static function size(int $bytes): string
    {
        $decimal = self::language() === 'en' ? '.' : ',';
        if ($bytes >= 1048576) { return number_format($bytes / 1048576, 1, $decimal, '') . ' MB'; }
        if ($bytes >= 1024) { return number_format($bytes / 1024, 1, $decimal, '') . ' KB'; }
        return $bytes . ' B';
    }

    /** @param list<array{href:string,label:string,class?:string}> $navLinks */
    public static function renderTopbar(string $pageHref, string $lang, array $navLinks): string
    {
        $english = $lang === 'en';
        $homeLabel = $english ? 'Home' : 'Pagina iniziale';
        $navLabel = $english ? 'Main navigation' : 'Navigazione principale';
        $langLabel = $english ? 'Language' : 'Lingua';
        $toDark = $english ? 'Switch to dark theme' : 'Attiva tema scuro';
        $toLight = $english ? 'Switch to light theme' : 'Attiva tema chiaro';
        $sep = str_contains($pageHref, '?') ? '&' : '?';

        $linksHtml = '';
        foreach ($navLinks as $item) {
            $cls = isset($item['class']) && $item['class'] !== '' ? ' class="' . self::escape($item['class']) . '"' : '';
            $linksHtml .= '<a' . $cls . ' href="' . self::escape($item['href']) . '">' . self::escape($item['label']) . '</a>';
        }

        $moonSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
        $sunSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>';
        $session = self::currentSessionUser();
        if ($session !== null) {
            $accEmail = (string) ($session['user']['email'] ?? '');
            $accShort = strlen($accEmail) > 22 ? substr($accEmail, 0, 20) . '…' : $accEmail;
            $accountHtml = '<a class="nav-account is-signed-in" href="account.php?lang=' . $lang . '" title="' . self::escape($accEmail) . '"><span class="acc-dot" aria-hidden="true"></span>' . self::escape($accShort ?: 'Account') . '</a>';
        } elseif (explode('?', $pageHref, 2)[0] === 'login.php') {
            $accountHtml = '';
        } else {
            $accLabel = $english ? 'Sign in' : 'Accedi';
            $accountHtml = '<a class="nav-account" href="login.php?lang=' . $lang . '">' . $accLabel . '</a>';
        }

        return '<header class="topbar">'
            . '<a class="brand" href="./?lang=' . $lang . '" aria-label="BIRDESK · ' . $homeLabel . '">'
            . '<img class="brand-light" src="assets/birdesk-wordmark.svg" alt="BIRDESK · BISPED remote desktop" width="203" height="60">'
            . '<img class="brand-dark" src="assets/birdesk-wordmark-dark.svg" alt="BIRDESK · BISPED remote desktop" width="203" height="60">'
            . '</a>'
            . '<nav class="main-nav" aria-label="' . $navLabel . '">' . $linksHtml . '</nav>'
            . '<div class="topbar-controls">'
            . $accountHtml
            . '<a class="theme-btn theme-to-dark" href="' . self::escape($pageHref . $sep . 'theme=dark&lang=' . $lang) . '" title="' . $toDark . '" aria-label="' . $toDark . '">' . $moonSvg . '</a>'
            . '<a class="theme-btn theme-to-light" href="' . self::escape($pageHref . $sep . 'theme=light&lang=' . $lang) . '" title="' . $toLight . '" aria-label="' . $toLight . '">' . $sunSvg . '</a>'
            . '<nav class="languages" aria-label="' . $langLabel . '">'
            . '<a href="' . self::escape($pageHref . $sep . 'lang=it') . '" lang="it" hreflang="it"' . (!$english ? ' aria-current="page"' : '') . '>IT</a>'
            . '<a href="' . self::escape($pageHref . $sep . 'lang=en') . '" lang="en" hreflang="en"' . ($english ? ' aria-current="page"' : '') . '>EN</a>'
            . '</nav>'
            . '</div>'
            . '</header>';
    }
}
