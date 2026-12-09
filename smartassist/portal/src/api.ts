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
    uncertain_write: "La risposta del server non è arrivata: l’operazione potrebbe essere stata registrata. Per la richiesta di assistenza puoi riprovare con gli stessi dati senza crearne una seconda; per i messaggi, aggiorna prima la conversazione.",
    invalid_response: "Il server ha restituito una risposta non valida. Aggiorna la pagina e verifica i dati prima di riprovare.",
    idempotency_key_reused: "Questa richiesta è già associata a dati diversi. Ricarica il modulo prima di inviarla.",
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
    uncertain_write: "No response arrived from the server: the operation may have been recorded. You can retry a support request with the same details without creating a duplicate; for messages, refresh the conversation first.",
    invalid_response: "The server returned an invalid response. Refresh and check the records before trying again.",
    idempotency_key_reused: "This request is already associated with different details. Reload the form before sending it.",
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
  idempotencyKey?: string,
): Promise<T> {
  const dict = messages[currentLang];
  if (!path.startsWith('/') || path.startsWith('//') || /[\u0000-\u0020\\#]/.test(path) || /(?:^|\/)\.\.(?:\/|\?|$)/.test(path)) throw new ApiError(0, dict.validation_error);
  method = method.toUpperCase();
  const mutation = !["GET", "HEAD", "OPTIONS"].includes(method) && !(method === "POST" && path === "/track");
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (mutation && csrf) headers["X-CSRF-Token"] = csrf;
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  let response: Response;
  try {
    response = await fetch(BASE + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
      signal,
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError")
      throw error;
    throw new ApiError(0, mutation ? dict.uncertain_write : dict.network_error);
  }
  const token = response.headers.get("X-CSRF-Token");
  if (token) setCsrf(token);
  const data = response.status === 204 ? null : await response.json().catch(() => null);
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
  if (data === null && response.status !== 204) throw new ApiError(response.status, dict.invalid_response);
  return data as T;
}

export function useResource<T>(path: string | null, body?: unknown) {
  const serialized = body === undefined ? undefined : JSON.stringify(body);
  const key = JSON.stringify([path, serialized]);
  const [state, setState] = useState<{ key: string; data: T | null; loading: boolean; error: Error | null }>({ key, data: null, loading: !!path, error: null });
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((x) => x + 1), []);

  useEffect(() => {
    if (!path) {
      setState({ key, data: null, loading: false, error: null });
      return;
    }
    const controller = new AbortController();
    setState({ key, data: null, loading: true, error: null });
    const payload = serialized === undefined ? undefined : JSON.parse(serialized);
    request<T>(path, serialized === undefined ? "GET" : "POST", payload, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setState({ key, data, loading: false, error: null });
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setState({ key, data: null, loading: false, error });
      });
    return () => controller.abort();
  }, [path, serialized, key, revision]);

  // Never expose the previous ticket for even one render when its token changes.
  const current = state.key === key ? state : { data: null, loading: !!path, error: null };
  return { ...current, refresh };
}
