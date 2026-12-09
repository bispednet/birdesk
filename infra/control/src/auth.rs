use super::*;
use axum::{
    extract::{Path, Query},
    Extension,
};

pub(crate) async fn authenticate(c: &Control, h: &HeaderMap, method: &str) -> ApiResult<Session> {
    let (token, csrf, cookie_hash) = if let Some(token) = bearer(h) {
        (token.to_owned(), String::new(), None)
    } else {
        let hash = digest(cookie(h).ok_or_else(denied)?);
        let row = sqlx::query("SELECT token,csrf FROM sessions WHERE token_hash=? AND expires>?")
            .bind(&hash)
            .bind(now())
            .fetch_optional(&c.db)
            .await?
            .ok_or_else(denied)?;
        let csrf: String = row.get("csrf");
        if !["GET", "HEAD", "OPTIONS"].contains(&method) {
            same_origin(c, h)?;
            if !constant(
                h.get("x-csrf-token")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or_default(),
                &csrf,
            ) {
                return Err(ApiError(StatusCode::FORBIDDEN, "csrf_rejected"));
            }
        }
        (
            c.unseal(row.get::<String, _>("token").as_str())?,
            csrf,
            Some(hash),
        )
    };
    let row = sqlx::query("SELECT user_id,native_id,mfa FROM tokens WHERE hash=? AND expires>?")
        .bind(digest(&token))
        .bind(now())
        .fetch_optional(&c.db)
        .await?
        .ok_or_else(denied)?;
    let user = c.identity(&token).await?;
    if user.id != row.get::<String, _>("user_id") {
        return Err(denied());
    }
    // Enabling MFA invalidates all pre-enrollment tokens; DB check is defense in depth.
    let enabled: Option<i64> = sqlx::query_scalar("SELECT enabled FROM mfa WHERE user_id=?")
        .bind(&user.id)
        .fetch_optional(&c.db)
        .await?;
    if enabled == Some(1) && row.get::<i64, _>("mfa") != 1 {
        return Err(denied());
    }
    Ok(Session {
        user,
        token,
        csrf,
        cookie_hash,
        native_id: row.get("native_id"),
        mfa_enrollment_required: c.config.require_mfa && enabled != Some(1),
    })
}
async fn issue(
    c: &Control,
    h: &HeaderMap,
    mut payload: Value,
    native_id: &str,
    mfa: bool,
    desktop: bool,
) -> ApiResult<Response> {
    let token = payload["access_token"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(denied)?;
    let user = c.identity(token).await?;
    sqlx::query("INSERT INTO tokens(hash,user_id,native_id,expires,mfa) VALUES(?,?,?,?,?) ON CONFLICT(hash) DO UPDATE SET user_id=excluded.user_id,native_id=excluded.native_id,expires=excluded.expires,mfa=excluded.mfa")
  .bind(digest(token)).bind(&user.id).bind(native_id).bind(now()+c.config.session_seconds).bind(if mfa{1}else{0}).execute(&c.db).await?;
    c.audit(&user.id, "login", if desktop { "native" } else { "web" })
        .await?;
    if desktop {
        payload["mfa_enrollment_required"] = json!(c.config.require_mfa && !mfa);
        return Ok(Json(payload).into_response());
    }
    if let Some(old) = cookie(h) {
        sqlx::query("DELETE FROM sessions WHERE token_hash=?")
            .bind(digest(old))
            .execute(&c.db)
            .await?;
    }
    let raw = random();
    let csrf = random();
    sqlx::query("INSERT INTO sessions(token_hash,token,user_id,csrf,expires) VALUES(?,?,?,?,?)")
        .bind(digest(&raw))
        .bind(c.seal(token))
        .bind(&user.id)
        .bind(&csrf)
        .bind(now() + c.config.session_seconds)
        .execute(&c.db)
        .await?;
    let mut r=Json(json!({"user":user,"csrf_token":csrf,"mfa_enrollment_required":c.config.require_mfa && !mfa,"capabilities":{"mfa":true,"smartassist":true,"parallel_sessions":true}})).into_response();
    r.headers_mut().insert(
        "set-cookie",
        format!(
            "birdesk_session={raw}; Path=/; HttpOnly; SameSite=Lax; Max-Age={}{}",
            c.config.session_seconds,
            if c.config.public_url.starts_with("https:") {
                "; Secure"
            } else {
                ""
            }
        )
        .parse()
        .unwrap(),
    );
    Ok(r)
}
async fn do_login(c: &Control, h: &HeaderMap, v: Value, desktop: bool) -> ApiResult<Response> {
    same_origin(c, h)?;
    c.limit("auth:global", 600, 60).await?;
    let challenge = v["challenge"].as_str().or_else(|| {
        if v["type"] == "email_code" {
            v["secret"].as_str()
        } else {
            None
        }
    });
    if let Some(challenge) = challenge {
        if challenge.len() > 128 {
            return Err(denied());
        }
        let key = digest(challenge);
        let row=sqlx::query("UPDATE challenges SET attempts=attempts+1 WHERE hash=? AND expires>? AND attempts<5 RETURNING payload,user_id,username,native_id")
   .bind(&key).bind(now()).fetch_optional(&c.db).await?.ok_or_else(denied)?;
        if let Some(name) = v["username"].as_str().filter(|s| !s.is_empty()) {
            if name != row.get::<String, _>("username") {
                return Err(denied());
            }
        }
        let native_id: String = row.get("native_id");
        if let Some(id) = v["id"].as_str().filter(|s| !s.is_empty()) {
            if id != native_id {
                return Err(denied());
            }
        }
        let code = v["code"]
            .as_str()
            .or_else(|| v["verificationCode"].as_str())
            .or_else(|| v["tfaCode"].as_str())
            .unwrap_or_default();
        if !mfa::verify(c, &row.get::<String, _>("user_id"), code, false).await? {
            return Err(denied());
        }
        let consumed = sqlx::query("DELETE FROM challenges WHERE hash=?")
            .bind(&key)
            .execute(&c.db)
            .await?
            .rows_affected();
        if consumed != 1 {
            return Err(denied());
        }
        let p = c.unseal(&row.get::<String, _>("payload"))?;
        let payload: Value = serde_json::from_str(&p).map_err(|_| denied())?;
        return issue(c, h, payload, &native_id, true, desktop).await;
    }
    let username = v["username"]
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .ok_or_else(denied)?;
    let password = v["password"]
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= 1024)
        .ok_or_else(denied)?;
    c.limit(&format!("login:{}", username.to_lowercase()), 12, 300)
        .await?;
    let native_id = v["id"]
        .as_str()
        .filter(|s| s.len() <= 100)
        .unwrap_or_default();
    let native_uuid = v["uuid"]
        .as_str()
        .filter(|s| s.len() <= 100)
        .unwrap_or_default();
    let payload=c.native(reqwest::Method::POST,"/api/login",None,Some(json!({"username":username,"password":password,"id":native_id,"uuid":native_uuid,"type":"account","autoLogin":false}))).await?;
    let user = c
        .identity(payload["access_token"].as_str().ok_or_else(denied)?)
        .await?;
    let enabled: Option<i64> = sqlx::query_scalar("SELECT enabled FROM mfa WHERE user_id=?")
        .bind(&user.id)
        .fetch_optional(&c.db)
        .await?;
    if enabled == Some(1) {
        let challenge = random();
        sqlx::query("DELETE FROM challenges WHERE expires<?")
            .bind(now())
            .execute(&c.db)
            .await?;
        sqlx::query("INSERT INTO challenges(hash,payload,user_id,username,native_id,expires) VALUES(?,?,?,?,?,?)")
   .bind(digest(&challenge)).bind(c.seal(&payload.to_string())).bind(&user.id).bind(username).bind(native_id).bind(now()+180).execute(&c.db).await?;
        return Ok(Json(if desktop {json!({"type":"email_check","tfa_type":"tfa_check","secret":challenge,"user":{"name":username},"mfa_required":true,"challenge":challenge})}else{json!({"mfa_required":true,"challenge":challenge})}).into_response());
    }
    issue(c, h, payload, native_id, false, desktop).await
}
pub async fn login(
    State(c): State<Arc<Control>>,
    h: HeaderMap,
    Json(v): Json<Value>,
) -> ApiResult<Response> {
    do_login(&c, &h, v, false).await
}
pub async fn desktop_login(
    State(c): State<Arc<Control>>,
    h: HeaderMap,
    Json(v): Json<Value>,
) -> ApiResult<Response> {
    do_login(&c, &h, v, true).await
}
pub async fn me(Extension(s): Extension<Session>) -> Json<Value> {
    Json(
        json!({"user":s.user,"csrf_token":s.csrf,"mfa_enrollment_required":s.mfa_enrollment_required,"capabilities":{"mfa":true,"smartassist":true,"parallel_sessions":true}}),
    )
}
pub async fn logout(
    State(c): State<Arc<Control>>,
    Extension(s): Extension<Session>,
) -> ApiResult<Response> {
    sqlx::query("DELETE FROM tokens WHERE hash=?")
        .bind(digest(&s.token))
        .execute(&c.db)
        .await?;
    if let Some(hash) = s.cookie_hash {
        sqlx::query("DELETE FROM sessions WHERE token_hash=?")
            .bind(hash)
            .execute(&c.db)
            .await?;
    }
    let _ = c
        .native(
            reqwest::Method::POST,
            "/api/logout",
            Some(&s.token),
            Some(json!({})),
        )
        .await;
    let mut r = Json(json!({"ok":true})).into_response();
    r.headers_mut().insert(
        "set-cookie",
        "birdesk_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"
            .parse()
            .unwrap(),
    );
    Ok(r)
}

pub(crate) async fn revoke_user(c: &Control, id: &str) -> ApiResult<()> {
    let mut tx = c.db.begin().await?;
    for statement in [
        "DELETE FROM tokens WHERE user_id=?",
        "DELETE FROM sessions WHERE user_id=?",
        "DELETE FROM challenges WHERE user_id=?",
    ] {
        sqlx::query(statement).bind(id).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    Ok(())
}

pub(crate) fn validate_new_password(value: &Value) -> ApiResult<&str> {
    let password = value.as_str().ok_or_else(|| bad("password_minimum_14"))?;
    if password.chars().count() < 14 {
        return Err(bad("password_minimum_14"));
    }
    // The existing native authority uses bcrypt. Its input limit is bytes,
    // including multibyte UTF-8 characters, and must never be silently truncated.
    if password.len() > 72 {
        return Err(bad("password_maximum_72_bytes"));
    }
    Ok(password)
}

pub async fn change_password(
    State(c): State<Arc<Control>>,
    Extension(s): Extension<Session>,
    Json(v): Json<Value>,
) -> ApiResult<Response> {
    let current = v["current_password"]
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= 1024)
        .ok_or_else(|| bad("invalid_current_password"))?;
    let password = validate_new_password(&v["new_password"])?;
    c.limit(&format!("password-change:{}", s.user.id), 5, 300)
        .await?;
    c.native(
        reqwest::Method::PUT,
        "/api/user/password",
        Some(&s.token),
        Some(json!({"current_password":current,"new_password":password})),
    )
    .await
    .map_err(|error| {
        if error.0 == StatusCode::UNAUTHORIZED {
            ApiError(StatusCode::FORBIDDEN, "invalid_current_password")
        } else {
            error
        }
    })?;
    // The native authority revokes its sessions in the password transaction.
    // Removing broker state also invalidates pending MFA login challenges.
    revoke_user(&c, &s.user.id).await?;
    c.audit(&s.user.id, "password.changed", &s.user.id).await?;
    let mut response = Json(json!({"ok":true,"reauthenticate":true})).into_response();
    response.headers_mut().insert(
        "set-cookie",
        http::HeaderValue::from_static(
            "birdesk_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
        ),
    );
    Ok(response)
}

pub(crate) fn proxy_route_allowed(path: &str) -> bool {
    if path.contains("..") || path.contains('%') || path.contains('\\') || path.contains("//") {
        return false;
    }
    let path = path.trim_end_matches('/');
    if path == "/api/user" {
        return false;
    }
    ![
        "/api/backup",
        "/api/restore",
        "/api/oauth",
        "/api/oidc",
        "/api/tfa",
        "/api/two-factor",
        "/api/server-config",
        "/api/settings/config",
        "/api/software",
        "/api/enable-users",
        "/api/user/password",
    ]
    .iter()
    .any(|prefix| path.starts_with(prefix))
}

pub async fn proxy(State(c): State<Arc<Control>>, r: Request) -> ApiResult<Response> {
    let path = r.uri().path().to_owned();
    if !proxy_route_allowed(&path) {
        return Err(ApiError(StatusCode::FORBIDDEN, "route_disabled"));
    }
    let s = authenticate(&c, r.headers(), r.method().as_str()).await?;
    if s.mfa_enrollment_required {
        return Err(ApiError(StatusCode::FORBIDDEN, "mfa_enrollment_required"));
    }
    // The management console owns customer data. Native inventory is admin-only;
    // native address books and tags keep their own per-user authorization.
    if [
        "/api/user",
        "/api/peers",
        "/api/device",
        "/api/ab/strategy",
        "/api/group",
    ]
    .iter()
    .any(|p| path.starts_with(p))
        && path != "/api/user/profile"
        && !s.user.is_admin
    {
        return Err(ApiError(StatusCode::FORBIDDEN, "administrator_required"));
    }
    let uri = r
        .uri()
        .path_and_query()
        .map(|x| x.as_str())
        .unwrap_or_default()
        .to_owned();
    let method =
        reqwest::Method::from_bytes(r.method().as_str().as_bytes()).map_err(|_| bad("method"))?;
    let body = axum::body::to_bytes(r.into_body(), 1024 * 1024)
        .await
        .map_err(|_| bad("request_too_large"))?;
    let mut request = c
        .client
        .request(method, format!("{}{}", c.config.native_url, uri))
        .bearer_auth(&s.token);
    if !body.is_empty() {
        request = request
            .header("content-type", "application/json")
            .body(body);
    }
    let res = request
        .send()
        .await
        .map_err(|_| ApiError(StatusCode::SERVICE_UNAVAILABLE, "native_unavailable"))?;
    let status = StatusCode::from_u16(res.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let bytes = bounded_response(res, 8 * 1024 * 1024).await?;
    Ok((status, [("content-type", "application/json")], bytes).into_response())
}
pub async fn users(
    State(c): State<Arc<Control>>,
    Extension(s): Extension<Session>,
) -> ApiResult<Json<Value>> {
    if !s.user.is_admin {
        return Err(ApiError(StatusCode::FORBIDDEN, "administrator_required"));
    }
    let mut users = Vec::new();
    for page in 1..=100 {
        let v = c
            .native(
                reqwest::Method::GET,
                &format!("/api/user-list?current={page}&pageSize=100"),
                Some(&s.token),
                None,
            )
            .await?;
        let data = v["data"].as_array().cloned().unwrap_or_default();
        let n = data.len();
        for u in data {
            let id = u["guid"]
                .as_str()
                .or_else(|| u["uuid"].as_str())
                .unwrap_or_default();
            users.push(json!({"id":id,"guid":id,"name":u["name"],"email":u["email"],"is_admin":u["is_admin"],"status":u["status"]}));
        }
        if n < 100 {
            break;
        }
    }
    Ok(Json(json!({"items":users})))
}
pub async fn create_user(
    State(c): State<Arc<Control>>,
    Extension(s): Extension<Session>,
    Json(v): Json<Value>,
) -> ApiResult<Json<Value>> {
    if !s.user.is_admin {
        return Err(ApiError(StatusCode::FORBIDDEN, "administrator_required"));
    }
    let name = v["name"]
        .as_str()
        .filter(|s| s.len() >= 3 && s.len() <= 100)
        .ok_or_else(|| bad("invalid_name"))?;
    let password = validate_new_password(&v["password"])?;
    let res=c.native(reqwest::Method::POST,"/api/user",Some(&s.token),Some(json!({"name":name,"password":password,"confirm-password":password,"email":v["email"].as_str().unwrap_or_default(),"is_admin":v["is_admin"].as_bool().unwrap_or(false),"group_name":"Default"}))).await?;
    c.audit(&s.user.id, "user.created", name).await?;
    Ok(Json(res))
}
pub async fn update_user(
    State(c): State<Arc<Control>>,
    Extension(s): Extension<Session>,
    Path(id): Path<String>,
    Json(v): Json<Value>,
) -> ApiResult<Json<Value>> {
    if !s.user.is_admin {
        return Err(ApiError(StatusCode::FORBIDDEN, "administrator_required"));
    }
    let id = uuid::Uuid::parse_str(&id)
        .map_err(|_| bad("invalid_user_id"))?
        .to_string();
    if v.get("status")
        .is_some_and(|s| s.as_i64().is_none_or(|n| ![0, 1].contains(&n)))
        || v.get("is_admin").is_some_and(|s| !s.is_boolean())
    {
        return Err(bad("invalid_user_fields"));
    }
    if id == s.user.id && (v["status"] == 0 || v["is_admin"] == false) {
        return Err(bad("cannot_disable_own_admin"));
    }
    let mut p = json!({"uuid":id});
    for field in ["name", "email", "status", "is_admin"] {
        if let Some(value) = v.get(field) {
            p[field] = value.clone();
        }
    }
    let res = c
        .native(reqwest::Method::PUT, "/api/user", Some(&s.token), Some(p))
        .await?;
    revoke_user(&c, &id).await?;
    c.audit(&s.user.id, "user.updated", &id).await?;
    Ok(Json(res))
}
pub async fn audit_list(
    State(c): State<Arc<Control>>,
    Extension(s): Extension<Session>,
    Query(page): Query<public::Page>,
) -> ApiResult<Json<Value>> {
    if !s.user.is_admin {
        return Err(ApiError(StatusCode::FORBIDDEN, "administrator_required"));
    }
    let (limit, offset) = page.bounds()?;
    let total: i64 = sqlx::query_scalar("SELECT count(*) FROM audit")
        .fetch_one(&c.db)
        .await?;
    let rows = sqlx::query(
        "SELECT id,at,actor,event,subject FROM audit ORDER BY at DESC,id DESC LIMIT ? OFFSET ?",
    )
    .bind(limit)
    .bind(offset)
    .fetch_all(&c.db)
    .await?;
    Ok(Json(
        json!({"items":rows.iter().map(|r|json!({"id":r.get::<String,_>("id"),"at":r.get::<i64,_>("at"),"actor":r.get::<String,_>("actor"),"event":r.get::<String,_>("event"),"subject":r.get::<String,_>("subject")})).collect::<Vec<_>>(),"total":total,"limit":limit,"offset":offset,"has_more":(offset+rows.len() as i64)<total}),
    ))
}

/// Native WebView SSO: header-only credential exchange, redirect contains no secret.
pub async fn native_session(State(c): State<Arc<Control>>, h: HeaderMap) -> ApiResult<Response> {
    if bearer(&h).is_none() {
        return Err(denied());
    }
    same_origin(&c, &h)?;
    let s = authenticate(&c, &h, "GET").await?;
    let raw = random();
    let csrf = random();
    sqlx::query("INSERT INTO sessions(token_hash,token,user_id,csrf,expires) VALUES(?,?,?,?,?)")
        .bind(digest(&raw))
        .bind(c.seal(&s.token))
        .bind(&s.user.id)
        .bind(csrf)
        .bind(now() + c.config.session_seconds)
        .execute(&c.db)
        .await?;
    let mut r = StatusCode::SEE_OTHER.into_response();
    r.headers_mut()
        .insert("location", "/smartassist/".parse().unwrap());
    r.headers_mut().insert(
        "set-cookie",
        format!(
            "birdesk_session={raw}; Path=/; HttpOnly; SameSite=Lax; Max-Age={}{}",
            c.config.session_seconds,
            if c.config.public_url.starts_with("https:") {
                "; Secure"
            } else {
                ""
            }
        )
        .parse()
        .unwrap(),
    );
    Ok(r)
}
