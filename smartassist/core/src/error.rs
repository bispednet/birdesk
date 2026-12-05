use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("{0}")]
    Validation(String),
    #[error("Risorsa non trovata")]
    NotFound,
    #[error("Operazione non autorizzata")]
    Forbidden,
    #[error("{0}")]
    Conflict(String),
    #[error("Database non disponibile")]
    Database(#[from] sqlx::Error),
    #[error("Errore di accesso ai file")]
    Io(#[from] std::io::Error),
    #[error("Chiave di cifratura errata o dati cifrati non validi")]
    Crypto,
    #[error("Formato non valido")]
    Json(#[from] serde_json::Error),
    #[error("Esportazione CSV non riuscita")]
    Csv(#[from] csv::Error),
}
pub type Result<T> = std::result::Result<T, Error>;
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        let status = match self {
            Self::Validation(_) => StatusCode::BAD_REQUEST,
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::Forbidden => StatusCode::FORBIDDEN,
            Self::Conflict(_) => StatusCode::CONFLICT,
            _ => StatusCode::INTERNAL_SERVER_ERROR,
        };
        (status, Json(json!({"error":self.to_string()}))).into_response()
    }
}
