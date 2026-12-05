import { useCallback, useEffect, useState } from "react";

const BASE = "/birdesk/v1";
let csrf: string | null = null;
let currentLang: "it" | "en" = "it";

export function setCsrf(token: string | null) {
  csrf = token;
}

export function setApiLang(lang: "it" | "en") {
  currentLang = lang;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const messages: Record<"it" | "en", Record<string, string>> = {
  it: {
    insufficient_minutes:
      "Il contratto non ha minuti sufficienti. Aggiungi una ricarica o scegli un altro contratto.",
    invalid_credentials: "Nome utente o password non corretti.",
    native_unauthorized:
      "Accesso non autorizzato. Controlla le credenziali e che il tuo account sia attivo.",
    unauthorized: "La sessione è scaduta. Accedi nuovamente.",
    forbidden: "Il tuo account non è autorizzato a questa operazione.",
    rate_limited:
      "Troppe richieste ravvicinate. Attendi qualche minuto e riprova.",
    invalid_tracking_token:
      "Il codice non è valido o è scaduto. Verifica di averlo copiato per intero.",
    not_found:
      "Questo elemento non è disponibile o non è visibile al tuo account.",
    ticket_closed: "La richiesta è chiusa e non accetta altri messaggi.",
    network_error:
      "Non riesco a raggiungere il servizio. Controlla la connessione e riprova.",
    server_error:
      "Il servizio non è disponibile in questo momento. Riprova tra poco.",
    validation_error: "Controlla i campi del modulo e riprova.",
    unknown_error: "Non è stato possibile completare l’operazione.",
  },
  en: {
    insufficient_minutes:
      "The contract does not have enough minutes. Add a top-up or pick another contract.",
    invalid_credentials: "Incorrect username or password.",
    native_unauthorized:
      "Unauthorized sign-in. Check your credentials and ensure your account is active.",
    unauthorized: "Your session has expired. Please sign in again.",
    forbidden: "Your account is not authorized to perform this action.",
    rate_limited:
      "Too many requests in a short time. Wait a few minutes and try again.",
    invalid_tracking_token:
      "The tracking code is invalid or expired. Check that you copied it completely.",
    not_found:
      "This item is not available or not visible to your account.",
    ticket_closed: "The request is closed and no longer accepts new messages.",
    network_error:
      "Unable to reach the service. Check your connection and try again.",
    server_error:
      "The service is currently unavailable. Please try again shortly.",
    validation_error: "Check the form fields and try again.",
    unknown_error: "The operation could not be completed.",
  },
};

export async function request<T>(
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const dict = messages[currentLang];
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (!["GET", "HEAD"].includes(method) && csrf) headers["X-CSRF-Token"] = csrf;
  let response: Response;
  try {
    response = await fetch(BASE + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
      signal,
      cache: "no-store",
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError")
      throw error;
    throw new ApiError(0, dict.network_error);
  }
  const token = response.headers.get("X-CSRF-Token");
  if (token) setCsrf(token);
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const raw =
      typeof data?.detail === "string"
        ? data.detail
        : typeof data?.error === "string"
          ? data.error
          : (data?.error?.code ?? data?.code);
    const fallback =
      response.status === 401
        ? dict.unauthorized
        : response.status === 403
          ? dict.forbidden
          : response.status === 429
            ? dict.rate_limited
            : response.status >= 500
              ? dict.server_error
              : response.status === 422
                ? dict.validation_error
                : dict.unknown_error;
    throw new ApiError(response.status, dict[raw] ?? fallback);
  }
  return data as T;
}

export function useResource<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(!!path);
  const [error, setError] = useState<Error | null>(null);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((x) => x + 1), []);

  useEffect(() => {
    if (!path) {
      setData(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    request<T>(path, "GET", undefined, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [path, revision]);

  return { data, loading, error, refresh };
}
