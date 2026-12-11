<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

namespace Bisped\Downloads;

require_once __DIR__ . '/AccountsDb.php';

final class Mailer
{
    public function __construct(
        private readonly AccountsConfig $config,
        private readonly AccountsDb $db,
    ) {}

    public function notifyUser(array $user, string $eventType, string $lang = 'it'): string
    {
        if (((int) ($user['email_notifications'] ?? 1)) !== 1) {
            return 'disabled_by_user';
        }
        if ($eventType === 'login' && ((int) ($user['notify_login'] ?? 1)) !== 1) {
            return 'disabled_login_notice';
        }
        $email = (string) ($user['email'] ?? '');
        $name = (string) ($user['display_name'] ?? $email);
        $en = $lang === 'en';
        [$subject, $body] = match ($eventType) {
            'welcome' => [
                $en ? 'Welcome to BIRDESK Account' : 'Benvenuto su BIRDESK Account',
                $en
                    ? "Hello {$name},\n\nYour BIRDESK account is active. You can manage your synchronized Address Book and notification settings at:\n{$this->config->publicOrigin}/account.php?lang=en\n\n— BISPED"
                    : "Ciao {$name},\n\nIl tuo account BIRDESK è attivo. Puoi gestire la Rubrica sincronizzata e le notifiche email su:\n{$this->config->publicOrigin}/account.php?lang=it\n\n— BISPED",
            ],
            'login' => [
                $en ? 'New sign-in to your BIRDESK account' : 'Nuovo accesso al tuo account BIRDESK',
                $en
                    ? "Hello {$name},\n\nA new sign-in to your BIRDESK account was recorded.\nIf this was not you, change your password or revoke active devices at:\n{$this->config->publicOrigin}/account.php?lang=en\n\n— BISPED"
                    : "Ciao {$name},\n\nÈ stato registrato un nuovo accesso al tuo account BIRDESK.\nSe non sei stato tu, modifica la password o revoca i dispositivi connessi su:\n{$this->config->publicOrigin}/account.php?lang=it\n\n— BISPED",
            ],
            default => [
                $en ? 'BIRDESK Account Notice' : 'Avviso account BIRDESK',
                "BIRDESK ({$this->config->publicOrigin})",
            ],
        };

        $status = $this->deliver($email, $subject, $body);
        $this->db->logNotification((string) $user['id'], $email, $eventType, $subject, $status);
        return $status;
    }

    private function deliver(string $to, string $subject, string $body): string
    {
        if ($this->config->smtpUrl !== '' && function_exists('curl_init')) {
            return $this->sendViaCurlSmtp($to, $subject, $body);
        }
        if (is_executable('/usr/sbin/sendmail')) {
            $headers = "From: BIRDESK <{$this->config->mailFrom}>\r\nContent-Type: text/plain; charset=UTF-8\r\n";
            return @mail($to, $subject, $body, $headers) ? 'sent_sendmail' : 'failed_sendmail';
        }
        return 'logged_no_smtp';
    }

    private function sendViaCurlSmtp(string $to, string $subject, string $body): string
    {
        $rawMessage = "From: BIRDESK <{$this->config->mailFrom}>\r\n"
            . "To: <{$to}>\r\n"
            . "Subject: =?UTF-8?B?" . base64_encode($subject) . "?=\r\n"
            . "MIME-Version: 1.0\r\n"
            . "Content-Type: text/plain; charset=UTF-8\r\n"
            . "\r\n"
            . $body . "\r\n";

        $stream = fopen('php://temp', 'r+');
        if ($stream === false) {
            return 'failed_temp_stream';
        }
        fwrite($stream, $rawMessage);
        rewind($stream);

        $ch = curl_init($this->config->smtpUrl);
        if ($ch === false) {
            fclose($stream);
            return 'failed_curl_init';
        }
        curl_setopt_array($ch, [
            CURLOPT_MAIL_FROM => '<' . $this->config->mailFrom . '>',
            CURLOPT_MAIL_RCPT => ['<' . $to . '>'],
            CURLOPT_READDATA => $stream,
            CURLOPT_UPLOAD => true,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 10,
            CURLOPT_USE_SSL => CURLUSESSL_ALL,
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
        ]);
        if ($this->config->smtpUser !== '') {
            curl_setopt($ch, CURLOPT_USERNAME, $this->config->smtpUser);
            curl_setopt($ch, CURLOPT_PASSWORD, $this->config->smtpPass);
        }
        $ok = curl_exec($ch);
        $code = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        fclose($stream);
        return ($ok !== false && ($code === 0 || ($code >= 200 && $code < 400))) ? 'sent_smtp' : 'failed_smtp';
    }
}
