use super::*;
use axum::{
    extract::{Path, Query},
    Extension,
};
use sodiumoxide::crypto::sign;

#[derive(Default, Deserialize)]
pub struct Page {
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}
impl Page {
    pub(crate) fn bounds(&self) -> ApiResult<(i64, i64)> {
        let limit = self.limit.unwrap_or(500);
        let offset = self.offset.unwrap_or(0);
        if !(1..=500).contains(&limit) || !(0..=10_000_000).contains(&offset) {
            return Err(bad("invalid_pagination"));
        }
        Ok((limit, offset))
    }
}
#[derive(Default, Deserialize)]
pub struct TicketQuery {
    // URL form values arrive as strings. `serde(flatten)` buffers them as
    // generic values, losing serde_urlencoded's numeric coercion for Page.
    limit: Option<i64>,
    offset: Option<i64>,
    #[serde(default)]
    q: String,
    #[serde(default)]
    status: String,
}

pub async fn settings(State(c): State<Arc<Control>>) -> ApiResult<Json<Value>> {
    // Keep this small endpoint independent of the logo and internal shop fields.
    // Only the contact details explicitly configured for the portal are public.
    let name: String = sqlx::query_scalar("SELECT COALESCE(name,'') FROM shop_config WHERE id=1")
        .fetch_one(c.smart.pool())
        .await?;
    let contact = |key| std::env::var(key).unwrap_or_default().trim().to_owned();
    Ok(Json(json!({
        "brand_name": "birdesk",
        "company_name": name,
        "support_email": contact("BIRDESK_SUPPORT_EMAIL"),
        "support_phone": contact("BIRDESK_SUPPORT_PHONE"),
        "native_console_url": "/smartassist/",
        "public_url": c.config.public_url,
    })))
}
// Catalogue metadata is small and signed; large binaries are hashed as streams.
// A bounded verifier/cache prevents anonymous catalogue refreshes from allocating
// whole client installers or rehashing every edition on each request.
use std::{collections::BTreeMap, sync::OnceLock};
use tokio::io::{AsyncReadExt, AsyncSeekExt};
static RELEASE_CACHE: OnceLock<tokio::sync::Mutex<BTreeMap<String, String>>> = OnceLock::new();
static RELEASE_IO: OnceLock<tokio::sync::Semaphore> = OnceLock::new();
async fn manifest(c: &Control) -> Vec<Value> {
    let directory = c.config.data_dir.join("releases");
    let key = std::env::var("BIRDESK_RELEASE_PUBLIC_KEY")
        .ok()
        .and_then(|v| STANDARD.decode(v).ok())
        .and_then(|v| sign::PublicKey::from_slice(&v));
    let Some(key) = key else { return vec![] };
    let path = directory.join("manifest.json");
    let Ok(meta) = tokio::fs::symlink_metadata(&path).await else {
        return vec![];
    };
    if !meta.is_file() || meta.is_symlink() || meta.len() > 1024 * 1024 {
        return vec![];
    }
    let Ok(bytes) = tokio::fs::read(path).await else {
        return vec![];
    };
    let Ok(envelope) = serde_json::from_slice::<Value>(&bytes) else {
        return vec![];
    };
    let payload = &envelope["payload"];
    let Some(signature) = envelope["signature"]
        .as_str()
        .and_then(|v| STANDARD.decode(v).ok())
        .and_then(|v| sign::Signature::from_bytes(&v).ok())
    else {
        return vec![];
    };
    let Ok(canonical) = serde_json::to_vec(payload) else {
        return vec![];
    };
    if !sign::verify_detached(&signature, &canonical, &key) || payload["schema"] != 1 {
        return vec![];
    }
    payload["releases"]
        .as_array()
        .filter(|v| v.len() <= 200)
        .cloned()
        .unwrap_or_default()
}
fn candidate(c: &Control, item: &Value) -> Option<(Value, PathBuf)> {
    let id = item["id"].as_str().filter(|v| {
        !v.is_empty()
            && v.len() <= 100
            && v.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
    })?;
    let file = item["file"].as_str().filter(|v| {
        !v.is_empty()
            && v.len() <= 180
            && !v.contains(['/', '\\'])
            && *v != "."
            && *v != ".."
            && *v != "manifest.json"
    })?;
    if ![Some("lite"), Some("technician")].contains(&item["edition"].as_str())
        || item["code_signed"] != true
    {
        return None;
    }
    if !item["published_at"]
        .as_str()
        .and_then(|v| chrono::DateTime::parse_from_rfc3339(v).ok())
        .is_some_and(|p| p.timestamp() <= now())
    {
        return None;
    }
    if item["size_bytes"]
        .as_u64()
        .is_none_or(|n| n == 0 || n > 2 * 1024 * 1024 * 1024)
    {
        return None;
    }
    let mut out = json!({"id":id,"download_url":format!("/birdesk/v1/downloads/{id}"),"signature_verified":true,"code_signed":true});
    for field in [
        "edition",
        "version",
        "platform",
        "architecture",
        "published_at",
        "size_bytes",
        "sha256",
    ] {
        out[field] = item[field].clone();
    }
    Some((out, c.config.data_dir.join("releases").join(file)))
}
async fn hash_open(file: &mut tokio::fs::File) -> std::io::Result<String> {
    let mut hash = Sha256::new();
    let mut buffer = vec![0u8; 128 * 1024];
    loop {
        let n = file.read(&mut buffer).await?;
        if n == 0 {
            break;
        }
        hash.update(&buffer[..n]);
    }
    file.rewind().await?;
    Ok(hex::encode(hash.finalize()))
}
async fn verified(c: &Control, edition: Option<&str>) -> Vec<(Value, PathBuf)> {
    let items = manifest(c).await;
    let mut result = Vec::new();
    for item in items {
        if edition.is_some_and(|s| item["edition"] != s) {
            continue;
        }
        let Some((v, path)) = candidate(c, &item) else {
            continue;
        };
        let Ok(meta) = tokio::fs::symlink_metadata(&path).await else {
            continue;
        };
        if !meta.is_file() || meta.is_symlink() || Some(meta.len()) != v["size_bytes"].as_u64() {
            continue;
        }
        let Ok(modified) = meta.modified().and_then(|m| {
            m.duration_since(std::time::UNIX_EPOCH)
                .map_err(std::io::Error::other)
        }) else {
            continue;
        };
        let cache_key = digest(format!(
            "{}:{}:{}:{}",
            path.display(),
            meta.len(),
            modified.as_nanos(),
            v["sha256"]
        ));
        let cache = RELEASE_CACHE.get_or_init(|| tokio::sync::Mutex::new(BTreeMap::new()));
        let hit = cache
            .lock()
            .await
            .get(&cache_key)
            .is_some_and(|s| Some(s.as_str()) == v["sha256"].as_str());
        if !hit {
            let _permit = RELEASE_IO
                .get_or_init(|| tokio::sync::Semaphore::new(2))
                .acquire()
                .await
                .unwrap();
            let Ok(mut file) = tokio::fs::File::open(&path).await else {
                continue;
            };
            let Ok(hash) = hash_open(&mut file).await else {
                continue;
            };
            if v["sha256"] != hash {
                continue;
            }
            let mut lock = cache.lock().await;
            if lock.len() >= 256 {
                lock.clear();
            }
            lock.insert(cache_key, hash);
        }
        if !result
            .iter()
            .any(|(r, _): &(Value, PathBuf)| r["id"] == v["id"])
        {
            result.push((v, path));
        }
    }
    result
}
pub async fn releases(State(c): State<Arc<Control>>) -> Json<Value> {
    Json(
        json!({"items":verified(&c,Some("lite")).await.into_iter().map(|(v,_)|v).collect::<Vec<_>>()}),
    )
}
pub async fn download(
    State(c): State<Arc<Control>>,
    Path(id): Path<String>,
    h: HeaderMap,
) -> ApiResult<Response> {
    // Filter by ID and require Technician identity before opening any binary.
    let item = manifest(&c)
        .await
        .into_iter()
        .find(|v| v["id"] == id)
        .ok_or(ApiError(StatusCode::NOT_FOUND, "not_found"))?;
    let (v, path) = candidate(&c, &item).ok_or(ApiError(StatusCode::NOT_FOUND, "not_found"))?;
    if v["edition"] == "technician" {
        let session = auth::authenticate(&c, &h, "GET").await?;
        if session.mfa_enrollment_required {
            return Err(ApiError(StatusCode::FORBIDDEN, "mfa_enrollment_required"));
        }
    }
    let _permit = RELEASE_IO
        .get_or_init(|| tokio::sync::Semaphore::new(2))
        .acquire()
        .await
        .unwrap();
    let meta = tokio::fs::symlink_metadata(&path)
        .await
        .map_err(|_| bad("file_unavailable"))?;
    if !meta.is_file() || meta.is_symlink() || Some(meta.len()) != v["size_bytes"].as_u64() {
        return Err(bad("file_changed"));
    }
    let mut file = tokio::fs::File::open(&path)
        .await
        .map_err(|_| bad("file_unavailable"))?;
    let hash = hash_open(&mut file)
        .await
        .map_err(|_| bad("file_unavailable"))?;
    if v["sha256"] != hash {
        return Err(bad("file_changed"));
    }
    let filename = path.file_name().unwrap().to_string_lossy();
    let mut r = Body::from_stream(tokio_util::io::ReaderStream::new(file)).into_response();
    r.headers_mut()
        .insert("content-type", "application/octet-stream".parse().unwrap());
    r.headers_mut()
        .insert("content-length", meta.len().to_string().parse().unwrap());
    let disposition = format!(
        "attachment; filename=\"{}\"",
        filename.replace(['"', '\r', '\n'], "")
    );
    r.headers_mut().insert(
        "content-disposition",
        disposition.parse().map_err(|_| bad("invalid_filename"))?,
    );
    Ok(r)
}
pub async fn ready(State(c): State<Arc<Control>>) -> ApiResult<Json<Value>> {
    sqlx::query("SELECT 1").execute(&c.db).await?;
    sqlx::query("SELECT 1").execute(c.smart.pool()).await?;
    let u = url::Url::parse(&c.config.native_url).map_err(|_| bad("native_config"))?;
    tokio::time::timeout(
        Duration::from_secs(2),
        tokio::net::TcpStream::connect(("127.0.0.1", u.port().unwrap_or(21114))),
    )
    .await
    .map_err(|_| ApiError(StatusCode::SERVICE_UNAVAILABLE, "native_not_ready"))?
    .map_err(|_| ApiError(StatusCode::SERVICE_UNAVAILABLE, "native_not_ready"))?;
    Ok(Json(json!({"ready":true,"runtime":"rust-monolith"})))
}
fn field<'a>(v: &'a Value, name: &str, min: usize, max: usize) -> ApiResult<&'a str> {
    v[name]
        .as_str()
        .map(str::trim)
        .filter(|s| s.len() >= min && s.len() <= max && !s.contains('\0'))
        .ok_or_else(|| bad("invalid_field"))
}
pub async fn request_support(
    State(c): State<Arc<Control>>,
    h: HeaderMap,
    Json(v): Json<Value>,
) -> ApiResult<Json<Value>> {
    same_origin(&c, &h)?;
    if v["consent"] != true || v["website"].as_str().is_some_and(|s| !s.is_empty()) {
        return Err(bad("consent_required"));
    }
    let name = field(&v, "name", 2, 200)?;
    let email = field(&v, "email", 3, 254)?;
    if !email.contains('@') {
        return Err(bad("invalid_email"));
    }
    let phone = v["phone"].as_str().unwrap_or_default();
    let device = v["device_id"].as_str().unwrap_or_default();
    if phone.len() > 60 || device.len() > 100 {
        return Err(bad("invalid_field"));
    }
    let subject = field(&v, "subject", 3, 200)?;
    let description = field(&v, "description", 10, 12000)?;
    let body_hash = digest(
        serde_json::to_vec(&json!({"name":name,"email":email,
        "phone":phone,"device_id":device,"subject":subject,"description":description}))
        .map_err(|_| bad("invalid_field"))?,
    );
    let key = h
        .get("idempotency-key")
        .map(|header| {
            let value = header
                .to_str()
                .map_err(|_| bad("invalid_idempotency_key"))?;
            let key = uuid::Uuid::parse_str(value).map_err(|_| bad("invalid_idempotency_key"))?;
            Ok::<_, ApiError>(digest(key.to_string()))
        })
        .transpose()?;
    if let Some(key) = &key {
        // A replay must not consume the customer's support submission quota.
        if let Some(row) = sqlx::query(
            "SELECT body_hash,response FROM support_request_keys WHERE key_hash=? AND expires>?",
        )
        .bind(key)
        .bind(now())
        .fetch_optional(&c.db)
        .await?
        {
            return replay_support(&c, &row, &body_hash);
        }
    }
    c.limit("support:global", 60, 3600).await?;
    c.limit(&format!("support:{}", email.to_lowercase()), 5, 3600)
        .await?;
    let mut tx = c.db.begin().await?;
    if let Some(key) = &key {
        // The first write obtains SQLite's writer lock. Concurrent identical
        // requests either commit once or read the completed encrypted response.
        sqlx::query("DELETE FROM support_request_keys WHERE key_hash=? AND expires<=?")
            .bind(key)
            .bind(now())
            .execute(&mut *tx)
            .await?;
        let inserted = sqlx::query("INSERT OR IGNORE INTO support_request_keys(key_hash,body_hash,response,expires) VALUES(?,?,?,?)")
            .bind(key).bind(&body_hash).bind("").bind(now()+86400)
            .execute(&mut *tx).await?.rows_affected();
        if inserted == 0 {
            let row =
                sqlx::query("SELECT body_hash,response FROM support_request_keys WHERE key_hash=?")
                    .bind(key)
                    .fetch_one(&mut *tx)
                    .await?;
            return replay_support(&c, &row, &body_hash);
        }
    }
    let id = uuid::Uuid::new_v4().to_string();
    let token = random();
    let stamp = chrono::Utc::now().to_rfc3339();
    let n:i64=sqlx::query_scalar("INSERT INTO support_requests(id,created_at,updated_at,customer_name,email,phone,device_id,subject,description,tracking_hash,tracking_expires) VALUES(?,?,?,?,?,?,?,?,?,?,?) RETURNING number")
  .bind(&id).bind(&stamp).bind(&stamp).bind(name).bind(email).bind(phone).bind(device).bind(subject).bind(description).bind(digest(&token)).bind(now()+90*86400).fetch_one(&mut *tx).await?;
    let response = json!({"id":id,"number":n.to_string(),"tracking_token":token,"tracking_url":format!("{}/support/track#{token}",c.config.public_url)});
    if let Some(key) = &key {
        sqlx::query("UPDATE support_request_keys SET response=? WHERE key_hash=?")
            .bind(c.seal(&response.to_string()))
            .bind(key)
            .execute(&mut *tx)
            .await?;
    }
    sqlx::query(
        "INSERT INTO audit(id,at,actor,event,subject) VALUES(?,?,'public','support.requested',?)",
    )
    .bind(uuid::Uuid::new_v4().to_string())
    .bind(now())
    .bind(&id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(response))
}

fn replay_support(
    c: &Control,
    row: &sqlx::sqlite::SqliteRow,
    body_hash: &str,
) -> ApiResult<Json<Value>> {
    if !constant(&row.get::<String, _>("body_hash"), body_hash) {
        return Err(ApiError(StatusCode::CONFLICT, "idempotency_key_reused"));
    }
    let response = c.unseal(&row.get::<String, _>("response"))?;
    Ok(Json(
        serde_json::from_str(&response).map_err(|_| bad("invalid_saved_response"))?,
    ))
}
async fn ticket_value(
    c: &Control,
    row: sqlx::sqlite::SqliteRow,
    private: bool,
    include_comments: bool,
) -> ApiResult<Value> {
    let id: String = row.get("id");
    let mut v = json!({"id":id,"number":row.get::<i64,_>("number").to_string(),"subject":row.get::<String,_>("subject"),"description":row.get::<String,_>("description"),"device_id":row.get::<String,_>("device_id"),"status":row.get::<String,_>("status"),"created_at":row.get::<String,_>("created_at"),"updated_at":row.get::<String,_>("updated_at"),"priority":"normal"});
    if private {
        for key in ["email", "phone", "customer_id"] {
            v[key] = json!(row.get::<Option<String>, _>(key));
        }
        v["name"] = json!(row.get::<String, _>("customer_name"));
    }
    if !include_comments {
        v["comment_count"] = json!(row.get::<i64, _>("comment_count"));
        v["comments"] = json!([]);
        return Ok(v);
    }
    let comments=sqlx::query("SELECT id,author,body,created_at,internal FROM support_comments WHERE ticket_id=? AND (internal=0 OR ?=1) ORDER BY created_at,id").bind(&id).bind(if private{1}else{0}).fetch_all(&c.db).await?;
    v["comments"]=json!(comments.iter().map(|r|json!({"id":r.get::<String,_>("id"),"author":r.get::<String,_>("author"),"body":r.get::<String,_>("body"),"created_at":r.get::<String,_>("created_at"),"internal":r.get::<i64,_>("internal")==1})).collect::<Vec<_>>());
    Ok(v)
}
pub async fn track(
    State(c): State<Arc<Control>>,
    Path(token): Path<String>,
) -> ApiResult<Json<Value>> {
    if token.len() > 128 {
        return Err(bad("invalid_token"));
    }
    c.limit("support-track", 600, 60).await?;
    let row =
        sqlx::query("SELECT * FROM support_requests WHERE tracking_hash=? AND tracking_expires>?")
            .bind(digest(token))
            .bind(now())
            .fetch_optional(&c.db)
            .await?
            .ok_or(ApiError(StatusCode::NOT_FOUND, "not_found"))?;
    Ok(Json(ticket_value(&c, row, false, true).await?))
}
/// Tracking tokens are bearer credentials. New clients send them in JSON so
/// reverse-proxy access logs never record them as part of the request path.
pub async fn track_body(
    State(c): State<Arc<Control>>,
    h: HeaderMap,
    Json(v): Json<Value>,
) -> ApiResult<Json<Value>> {
    same_origin(&c, &h)?;
    let token = field(&v, "token", 1, 128)?.to_owned();
    track(State(c), Path(token)).await
}
pub async fn track_comment_body(
    State(c): State<Arc<Control>>,
    h: HeaderMap,
    Json(v): Json<Value>,
) -> ApiResult<Json<Value>> {
    let token = field(&v, "token", 1, 128)?.to_owned();
    track_comment(State(c), Path(token), h, Json(v)).await
}
pub async fn track_comment(
    State(c): State<Arc<Control>>,
    Path(token): Path<String>,
    h: HeaderMap,
    Json(v): Json<Value>,
) -> ApiResult<Json<Value>> {
    same_origin(&c, &h)?;
    if token.is_empty() || token.len() > 128 {
        return Err(bad("invalid_token"));
    }
    let hash = digest(token);
    c.limit("support-comment:global", 600, 60).await?;
    c.limit(&format!("support-comment:{hash}"), 20, 3600)
        .await?;
    let id:Option<String>=sqlx::query_scalar("SELECT id FROM support_requests WHERE tracking_hash=? AND tracking_expires>? AND status!='closed'").bind(hash).bind(now()).fetch_optional(&c.db).await?;
    add_comment(
        &c,
        &id.ok_or(ApiError(StatusCode::NOT_FOUND, "not_found"))?,
        "Cliente",
        field(&v, "body", 1, 12000)?,
        false,
    )
    .await
}
async fn add_comment(
    c: &Control,
    id: &str,
    author: &str,
    body: &str,
    internal: bool,
) -> ApiResult<Json<Value>> {
    let cid = uuid::Uuid::new_v4().to_string();
    let stamp = chrono::Utc::now().to_rfc3339();
    let mut tx = c.db.begin().await?;
    let inserted = sqlx::query("INSERT INTO support_comments(id,ticket_id,author,body,created_at,internal) SELECT ?,id,?,?,?,? FROM support_requests WHERE id=?")
        .bind(&cid).bind(author).bind(body).bind(&stamp).bind(if internal{1}else{0}).bind(id)
        .execute(&mut *tx).await?.rows_affected();
    if inserted != 1 {
        return Err(ApiError(StatusCode::NOT_FOUND, "not_found"));
    }
    sqlx::query("UPDATE support_requests SET updated_at=? WHERE id=?")
        .bind(&stamp)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(
        json!({"id":cid,"body":body,"author":author,"created_at":stamp,"internal":internal}),
    ))
}
pub async fn tickets(
    State(c): State<Arc<Control>>,
    Extension(_s): Extension<Session>,
    Query(query): Query<TicketQuery>,
) -> ApiResult<Json<Value>> {
    let (limit, offset) = Page {
        limit: query.limit,
        offset: query.offset,
    }
    .bounds()?;
    if query.q.len() > 200
        || ![
            "",
            "open",
            "new",
            "in_progress",
            "waiting_customer",
            "resolved",
            "closed",
        ]
        .contains(&query.status.as_str())
    {
        return Err(bad("invalid_ticket_filter"));
    }
    // INSTR treats user input as literal text; '%' and '_' do not become wildcards.
    let search = query.q.trim().to_lowercase();
    let filter = "(?='' OR (?='open' AND status NOT IN ('closed','resolved')) OR (?='closed' AND status IN ('closed','resolved')) OR (? NOT IN ('open','closed') AND status=?)) AND (?='' OR instr(lower(customer_name||' '||email||' '||subject||' '||device_id||' '||number),?)>0)";
    let count_sql = format!("SELECT count(*) FROM support_requests WHERE {filter}");
    let total: i64 = sqlx::query_scalar(sqlx::AssertSqlSafe(count_sql))
        .bind(&query.status)
        .bind(&query.status)
        .bind(&query.status)
        .bind(&query.status)
        .bind(&query.status)
        .bind(&search)
        .bind(&search)
        .fetch_one(&c.db)
        .await?;
    let list_sql = format!("SELECT support_requests.*,(SELECT count(*) FROM support_comments WHERE ticket_id=support_requests.id) AS comment_count FROM support_requests WHERE {filter} ORDER BY number DESC LIMIT ? OFFSET ?");
    let rows = sqlx::query(sqlx::AssertSqlSafe(list_sql))
        .bind(&query.status)
        .bind(&query.status)
        .bind(&query.status)
        .bind(&query.status)
        .bind(&query.status)
        .bind(&search)
        .bind(&search)
        .bind(limit)
        .bind(offset)
        .fetch_all(&c.db)
        .await?;
    let mut items = Vec::new();
    for row in rows {
        items.push(ticket_value(&c, row, true, false).await?)
    }
    let n = items.len();
    let open_count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM support_requests WHERE status NOT IN ('closed','resolved')",
    )
    .fetch_one(&c.db)
    .await?;
    Ok(Json(
        json!({"items":items,"total":total,"limit":limit,"offset":offset,"has_more":(offset+n as i64)<total,"open_count":open_count}),
    ))
}
pub async fn ticket(
    State(c): State<Arc<Control>>,
    Extension(_s): Extension<Session>,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let row = sqlx::query("SELECT * FROM support_requests WHERE id=?")
        .bind(id)
        .fetch_optional(&c.db)
        .await?
        .ok_or(ApiError(StatusCode::NOT_FOUND, "not_found"))?;
    Ok(Json(ticket_value(&c, row, true, true).await?))
}
pub async fn ticket_update(
    State(c): State<Arc<Control>>,
    Extension(s): Extension<Session>,
    Path(id): Path<String>,
    Json(v): Json<Value>,
) -> ApiResult<Json<Value>> {
    let status = field(&v, "status", 1, 30)?;
    if ![
        "new",
        "in_progress",
        "waiting_customer",
        "resolved",
        "closed",
    ]
    .contains(&status)
    {
        return Err(bad("invalid_status"));
    }
    let n = sqlx::query("UPDATE support_requests SET status=?,updated_at=? WHERE id=?")
        .bind(status)
        .bind(chrono::Utc::now().to_rfc3339())
        .bind(&id)
        .execute(&c.db)
        .await?
        .rows_affected();
    if n != 1 {
        return Err(ApiError(StatusCode::NOT_FOUND, "not_found"));
    }
    c.audit(&s.user.id, "support.updated", &id).await?;
    Ok(Json(json!({"ok":true})))
}
pub async fn ticket_comment(
    State(c): State<Arc<Control>>,
    Extension(s): Extension<Session>,
    Path(id): Path<String>,
    Json(v): Json<Value>,
) -> ApiResult<Json<Value>> {
    add_comment(
        &c,
        &id,
        &s.user.name,
        field(&v, "body", 1, 12000)?,
        v["internal"].as_bool().unwrap_or(false),
    )
    .await
}

pub async fn all_releases(
    State(c): State<Arc<Control>>,
    Extension(_s): Extension<Session>,
) -> Json<Value> {
    Json(json!({"items":verified(&c,None).await.into_iter().map(|(v,_)|v).collect::<Vec<_>>()}))
}
