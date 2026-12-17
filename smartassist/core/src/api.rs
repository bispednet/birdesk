use crate::*;
use axum::{
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post, put},
    Extension, Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;

/// Mount under /smartassist/api after host session+CSRF middleware.
/// Even if accidentally mounted without middleware, every handler requires Principal.
pub fn private_router(app: Arc<SmartAssist>) -> Router {
    Router::new()
        .route("/stats", get(stats))
        .route("/workshop-options", put(save_workshop_options))
        .route("/repair-prices", get(repair_prices).put(save_repair_prices))
        .route("/repairs", get(repairs).post(create_repair))
        .route(
            "/repairs/{id}",
            get(repair).put(update_repair).delete(delete_repair),
        )
        .route("/repairs/{id}/status", post(repair_status))
        .route("/repairs/{id}/work", get(repair_work))
        .route("/repairs/{id}/pickup-notice", post(pickup_notice))
        .route("/repairs/{id}/handover", post(handover))
        .route("/repairs/{id}/handover-document", get(handover_document))
        .route("/handover-settings", post(save_handover_settings))
        .route("/epson/check", post(epson_check))
        .route("/epson/departments", post(epson_departments))
        .route("/epson/departments/change", post(change_epson_department))
        .route("/epson/resolve", post(epson_resolve))
        .route("/customers", get(customers).post(create_customer))
        .route("/customers/check", get(check_customer))
        .route("/customers/{id}", get(customer).put(update_customer))
        .route("/customers/{id}/repairs", get(history))
        .route("/suggestions", get(suggestions))
        .route("/meta", get(meta).post(save_meta))
        .layer(DefaultBodyLimit::max(512 * 1024))
        .with_state(app)
}
/// Mount only these routes without authentication. Host MUST enforce a shared per-IP
/// rate limit and no-store/referrer-policy headers; never expose private_router publicly.
pub fn public_router(app: Arc<SmartAssist>) -> Router {
    Router::new()
        .route("/identity", get(public_identity))
        .route("/track", get(track_query).post(track_body))
        .route("/track/{code}", get(track_path))
        .layer(DefaultBodyLimit::max(16 * 1024))
        .with_state(app)
}
/// Mount under /birdesk/v2 with the same host session+CSRF middleware.
pub fn remote_router(app: Arc<SmartAssist>) -> Router {
    Router::new()
        .route("/devices", get(devices))
        .route("/devices/{id}", get(device).patch(update_device))
        .route("/devices/{id}/customer", put(associate_device))
        .route("/customers/{id}/devices", get(customer_devices))
        .route("/sessions", get(sessions).post(create_session))
        .route("/sessions/{id}", get(session))
        .route("/sessions/{id}/customer", put(associate_session))
        .route("/sessions/{id}/stop", post(stop_session))
        .route("/sessions/{id}/close", post(stop_session))
        .route("/sessions/{id}/billing", put(billing))
        .route("/sessions/{id}/billing/confirm", post(confirm_billing))
        .route("/reports", get(reports))
        .route("/reports/lab", get(lab_report))
        .route("/reports/export.csv", get(report_csv))
        .route("/billing/exports/danea", post(export_danea))
        .route("/billing/exports/{id}/xml", get(download_danea))
        .route("/customers/{id}/external/danea", put(danea_customer_code))
        .layer(DefaultBodyLimit::max(512 * 1024))
        .with_state(app)
}
type App = State<Arc<SmartAssist>>;
type User = Extension<Principal>;
#[derive(Default, Deserialize)]
struct Search {
    #[serde(default)]
    q: String,
}
#[derive(Default, Deserialize)]
struct Duplicate {
    #[serde(default)]
    mobile: String,
    #[serde(default)]
    name: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StatusInput {
    state_id: i64,
    updated_at: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PickupInput {
    pickup_token: String,
    #[serde(default)]
    channel: Option<String>,
    #[serde(default)]
    agreed_on: Option<String>,
}
#[derive(Default, Deserialize)]
struct Track {
    #[serde(default)]
    code: String,
    phone: Option<String>,
}
#[derive(Deserialize)]
struct Association {
    customer_id: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DeviceAssociation {
    // Missing and explicitly null differ. Only an explicit null can unlink a device.
    customer_id: Value,
    expected_revision: Option<i64>,
}
#[derive(Deserialize)]
struct DevicePatch {
    alias: Option<String>,
    notes: Option<String>,
}
#[derive(Deserialize)]
struct BillingInput {
    billable_minutes: i64,
    hourly_rate_cents: i64,
    #[serde(default)]
    note: String,
}
#[derive(Deserialize)]
struct CodeInput {
    code: String,
}

async fn stats(
    State(a): App,
    Extension(_): User,
    directory: Option<Extension<OperatorDirectory>>,
) -> Result<Json<Stats>> {
    Ok(Json(
        a.stats_with_directory(chrono::Utc::now(), directory.as_deref())
            .await?,
    ))
}
async fn save_workshop_options(
    State(a): App,
    Extension(p): User,
    directory: Option<Extension<OperatorDirectory>>,
    Json(input): Json<workshop::Options>,
) -> Result<Json<workshop::Options>> {
    Ok(Json(
        a.save_workshop_options(&p, directory.as_deref(), input)
            .await?,
    ))
}
async fn repairs(
    State(a): App,
    Extension(p): User,
    directory: Option<Extension<OperatorDirectory>>,
    Query(mut q): Query<RepairFilter>,
) -> Result<Response> {
    q.operator_id = p.id;
    let (items, total) = a
        .list_repairs_with_directory(&q, chrono::Utc::now(), directory.as_deref())
        .await?;
    Ok(([("x-total-count", total.to_string())], Json(items)).into_response())
}
async fn repair(State(a): App, Extension(_): User, Path(id): Path<String>) -> Result<Json<Repair>> {
    Ok(Json(a.get_repair(&id).await?))
}
async fn repair_prices(State(a): App, Extension(_): User) -> Result<Json<workshop::PriceList>> {
    Ok(Json(a.repair_prices().await?))
}
async fn save_repair_prices(
    State(a): App,
    Extension(p): User,
    Json(input): Json<Value>,
) -> Result<Json<workshop::PriceList>> {
    Ok(Json(a.save_repair_prices(&p, input).await?))
}
async fn repair_work(
    State(a): App,
    Extension(_): User,
    Path(id): Path<String>,
) -> Result<Json<workshop::WorkSummary>> {
    let mut db = a.pool.acquire().await?;
    Ok(Json(workshop::summary(&mut db, &id).await?))
}
async fn create_repair(
    State(a): App,
    Extension(p): User,
    directory: Option<Extension<OperatorDirectory>>,
    Json(input): Json<Repair>,
) -> Result<impl IntoResponse> {
    Ok((
        StatusCode::CREATED,
        Json(
            a.create_repair_with_directory(&p, input, directory.as_deref())
                .await?,
        ),
    ))
}
async fn update_repair(
    State(a): App,
    Extension(p): User,
    directory: Option<Extension<OperatorDirectory>>,
    Path(id): Path<String>,
    Json(input): Json<Value>,
) -> Result<Json<Repair>> {
    let include_pin = input.get("pin").is_some();
    let mut repair = a
        .update_repair_with_directory(&p, &id, input, directory.as_deref())
        .await?;
    if !include_pin {
        repair.pin.clear();
    }
    Ok(Json(repair))
}
async fn delete_repair(
    State(a): App,
    Extension(p): User,
    Path(id): Path<String>,
) -> Result<Json<Value>> {
    a.delete_repair(&p, &id).await?;
    Ok(Json(json!({"deleted":true})))
}
async fn repair_status(
    State(a): App,
    Extension(p): User,
    directory: Option<Extension<OperatorDirectory>>,
    Path(id): Path<String>,
    Json(input): Json<StatusInput>,
) -> Result<Json<Value>> {
    a.set_repair_status_if(
        &p,
        &id,
        input.state_id,
        input.updated_at.as_deref(),
        directory.as_deref(),
    )
    .await?;
    Ok(Json(json!({"success":true,"state_id":input.state_id})))
}
async fn pickup_notice(
    State(a): App,
    Extension(p): User,
    Path(id): Path<String>,
    Json(input): Json<PickupInput>,
) -> Result<Json<Value>> {
    Ok(Json(
        a.record_pickup(
            &p,
            &id,
            &input.pickup_token,
            input.channel.as_deref().unwrap_or("whatsapp"),
            input.agreed_on.as_deref(),
        )
        .await?,
    ))
}
async fn handover(
    State(a): App,
    Extension(p): User,
    Path(id): Path<String>,
    local: Option<Extension<LocalCheckout>>,
    Json(input): Json<handover::HandoverInput>,
) -> Result<Json<Value>> {
    if input.document_type == "E" {
        if local.is_none() {
            return Err(Error::Forbidden);
        }
        return Ok(Json(a.epson_sale(&p, &id, input).await?));
    }
    Ok(Json(a.handover(&p, &id, input).await?))
}
async fn epson_check(
    State(a): App,
    Extension(p): User,
    local: Option<Extension<LocalCheckout>>,
    Json(input): Json<checkout::Check>,
) -> Result<Json<epson::Configuration>> {
    if local.is_none() || !p.is_admin {
        return Err(Error::Forbidden);
    }
    Ok(Json(a.epson_check(input).await?))
}
async fn epson_departments(
    State(a): App,
    Extension(p): User,
    local: Option<Extension<LocalCheckout>>,
    Json(input): Json<checkout::departments::Read>,
) -> Result<Json<Value>> {
    if local.is_none() || !p.is_admin {
        return Err(Error::Forbidden);
    }
    Ok(Json(a.epson_departments(&p, input).await?))
}

async fn change_epson_department(
    State(a): App,
    Extension(p): User,
    local: Option<Extension<LocalCheckout>>,
    Json(input): Json<checkout::departments::Change>,
) -> Result<Json<Value>> {
    if local.is_none() || !p.is_admin {
        return Err(Error::Forbidden);
    }
    Ok(Json(a.change_epson_department(&p, input).await?))
}

async fn epson_resolve(
    State(a): App,
    Extension(p): User,
    local: Option<Extension<LocalCheckout>>,
    Json(input): Json<checkout::Resolution>,
) -> Result<Json<Value>> {
    if local.is_none() || !p.is_admin {
        return Err(Error::Forbidden);
    }
    a.resolve_epson(&p, input).await?;
    Ok(Json(json!({"ok":true})))
}
async fn handover_document(
    State(a): App,
    Extension(_): User,
    Path(id): Path<String>,
) -> Result<Json<Value>> {
    Ok(Json(a.handover_document(&id).await?))
}
async fn save_handover_settings(
    State(a): App,
    Extension(p): User,
    local: Option<Extension<LocalCheckout>>,
    Json(settings): Json<handover::Settings>,
) -> Result<Json<Value>> {
    Ok(Json(
        a.save_handover_settings(&p, settings, local.is_some())
            .await?,
    ))
}
async fn customers(
    State(a): App,
    Extension(_): User,
    Query(q): Query<CustomerFilter>,
) -> Result<Response> {
    let (items, total) = a.list_customers_page(&q).await?;
    Ok(([("x-total-count", total.to_string())], Json(items)).into_response())
}
async fn customer(
    State(a): App,
    Extension(_): User,
    Path(id): Path<String>,
) -> Result<Json<Customer>> {
    Ok(Json(a.get_customer(&id).await?))
}
async fn create_customer(
    State(a): App,
    Extension(p): User,
    Json(input): Json<Customer>,
) -> Result<impl IntoResponse> {
    Ok((
        StatusCode::CREATED,
        Json(a.create_customer(&p, input).await?),
    ))
}
async fn update_customer(
    State(a): App,
    Extension(p): User,
    Path(id): Path<String>,
    Json(input): Json<Value>,
) -> Result<Json<Customer>> {
    Ok(Json(a.update_customer(&p, &id, input).await?))
}
async fn check_customer(
    State(a): App,
    Extension(_): User,
    Query(q): Query<Duplicate>,
) -> Result<Json<Value>> {
    Ok(Json(match a.find_duplicate(&q.mobile, &q.name).await? {
        Some(c) => json!({"exists":true,"history":a.customer_history(&c.id).await?,"customer":c}),
        None => json!({"exists":false}),
    }))
}
async fn history(
    State(a): App,
    Extension(_): User,
    Path(id): Path<String>,
) -> Result<Json<Vec<Value>>> {
    Ok(Json(a.customer_history(&id).await?))
}
fn suggestion_data() -> Value {
    serde_json::from_str(include_str!("../schema/suggestions.json"))
        .expect("bundled suggestions must be valid JSON")
}
async fn suggestions(Extension(_): User) -> Json<Value> {
    Json(suggestion_data())
}
async fn meta(
    State(a): App,
    Extension(p): User,
    local: Option<Extension<LocalCheckout>>,
    directory: Option<Extension<OperatorDirectory>>,
) -> Result<Json<Value>> {
    let multi_technician =
        workshop::multi_technician(&mut *a.pool.acquire().await?, directory.as_deref()).await?;
    let operators = if multi_technician {
        OperatorDirectory::list(directory.as_deref(), &p)
    } else {
        Vec::new()
    };
    Ok(Json(
        json!({"shop":a.shop_config().await?,"states":models::states(),"suggestions":suggestion_data(),"operators":operators,
               "multi_technician":multi_technician,
               "handover":a.handover_settings(&p, local.is_some()).await?}),
    ))
}
async fn save_meta(
    State(a): App,
    Extension(p): User,
    Json(input): Json<ShopConfig>,
) -> Result<Json<Value>> {
    a.save_shop_config(&p, input).await?;
    Ok(Json(json!({"updated":true})))
}
async fn public_identity(State(a): App) -> Result<Response> {
    Ok((
        [
            (header::CACHE_CONTROL, "no-store"),
            (header::REFERRER_POLICY, "no-referrer"),
        ],
        Json(a.public_identity().await?),
    )
        .into_response())
}
async fn track_body(State(a): App, Json(q): Json<Track>) -> Result<Response> {
    tracking_response(a.public_tracking(&q.code, q.phone.as_deref()).await)
}
async fn track_query(State(a): App, Query(q): Query<Track>) -> Result<Response> {
    tracking_response(a.public_tracking(&q.code, q.phone.as_deref()).await)
}
async fn track_path(
    State(a): App,
    Path(code): Path<String>,
    Query(q): Query<Track>,
) -> Result<Response> {
    tracking_response(a.public_tracking(&code, q.phone.as_deref()).await)
}
fn tracking_response(value: Result<Value>) -> Result<Response> {
    match value {
        Ok(v) => Ok((
            [
                (header::CACHE_CONTROL, "no-store"),
                (header::REFERRER_POLICY, "no-referrer"),
            ],
            Json(v),
        )
            .into_response()),
        Err(Error::NotFound) => Ok((
            StatusCode::NOT_FOUND,
            [(header::CACHE_CONTROL, "no-store")],
            Json(json!({"error":"Codice o recapito non valido"})),
        )
            .into_response()),
        Err(e) => Err(e),
    }
}
async fn devices(
    State(a): App,
    Extension(_): User,
    Query(q): Query<Search>,
) -> Result<Json<Vec<Device>>> {
    Ok(Json(a.list_devices(&q.q).await?))
}
async fn device(State(a): App, Extension(_): User, Path(id): Path<String>) -> Result<Json<Device>> {
    Ok(Json(a.get_device(&id).await?))
}
async fn customer_devices(
    State(a): App,
    Extension(_): User,
    Path(id): Path<String>,
) -> Result<Json<Vec<Device>>> {
    Ok(Json(a.customer_devices(&id).await?))
}
async fn update_device(
    State(a): App,
    Extension(p): User,
    Path(id): Path<String>,
    Json(input): Json<DevicePatch>,
) -> Result<Json<Device>> {
    Ok(Json(
        a.update_device(&p, &id, input.alias, input.notes).await?,
    ))
}
async fn associate_device(
    State(a): App,
    Extension(p): User,
    local: Option<Extension<LocalDeviceDirectory>>,
    Path(id): Path<String>,
    Json(input): Json<DeviceAssociation>,
) -> Result<Json<Device>> {
    let customer_id = match input.customer_id {
        Value::String(id) if !id.trim().is_empty() => Some(id),
        Value::Null => None,
        _ => return Err(Error::Validation("Cliente non valido".into())),
    };
    Ok(Json(
        a.link_device(
            &p,
            &id,
            customer_id,
            input.expected_revision,
            local.is_some(),
        )
        .await?,
    ))
}
async fn sessions(
    State(a): App,
    Extension(p): User,
    Query(q): Query<SessionFilter>,
) -> Result<Json<Vec<RemoteSession>>> {
    Ok(Json(a.list_sessions(&p, q).await?))
}
async fn session(
    State(a): App,
    Extension(p): User,
    Path(id): Path<String>,
) -> Result<Json<RemoteSession>> {
    Ok(Json(a.get_session(&p, &id).await?))
}
async fn create_session(
    State(a): App,
    Extension(p): User,
    Json(input): Json<NewSession>,
) -> Result<impl IntoResponse> {
    Ok((
        StatusCode::CREATED,
        Json(a.create_session(&p, input).await?),
    ))
}
async fn associate_session(
    State(a): App,
    Extension(p): User,
    Path(id): Path<String>,
    Json(input): Json<Association>,
) -> Result<Json<RemoteSession>> {
    Ok(Json(a.associate_session(&p, &id, input.customer_id).await?))
}
async fn stop_session(
    State(a): App,
    Extension(p): User,
    Path(id): Path<String>,
) -> Result<Json<RemoteSession>> {
    Ok(Json(a.stop_session(&p, &id).await?))
}
async fn billing(
    State(a): App,
    Extension(p): User,
    Path(id): Path<String>,
    Json(input): Json<BillingInput>,
) -> Result<Json<RemoteSession>> {
    Ok(Json(
        a.update_billing(
            &p,
            &id,
            input.billable_minutes,
            input.hourly_rate_cents,
            &input.note,
        )
        .await?,
    ))
}
async fn confirm_billing(
    State(a): App,
    Extension(p): User,
    Path(id): Path<String>,
) -> Result<Json<RemoteSession>> {
    Ok(Json(a.confirm_billing(&p, &id).await?))
}
async fn reports(
    State(a): App,
    Extension(p): User,
    Query(q): Query<SessionFilter>,
) -> Result<Json<Report>> {
    Ok(Json(a.report(&p, q).await?))
}
async fn lab_report(
    State(a): App,
    Extension(p): User,
    Query(q): Query<lab::LabFilter>,
) -> Result<Response> {
    let data = a.lab_report(&p, q).await?;
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(data)).into_response())
}
async fn report_csv(
    State(a): App,
    Extension(p): User,
    Query(q): Query<SessionFilter>,
) -> Result<Response> {
    Ok((
        [
            (header::CONTENT_TYPE, "text/csv; charset=utf-8"),
            (
                header::CONTENT_DISPOSITION,
                "attachment; filename=birdesk-consuntivi.csv",
            ),
            (header::CACHE_CONTROL, "no-store"),
        ],
        a.report_csv(&p, q).await?,
    )
        .into_response())
}
async fn export_danea(
    State(a): App,
    Extension(p): User,
    Json(input): Json<DaneaExportRequest>,
) -> Result<Json<DaneaExport>> {
    Ok(Json(a.export_danea(&p, input).await?))
}
async fn download_danea(
    State(a): App,
    Extension(p): User,
    Path(id): Path<String>,
) -> Result<Response> {
    Ok((
        [
            (header::CONTENT_TYPE, "application/xml; charset=utf-8"),
            (
                header::CONTENT_DISPOSITION,
                "attachment; filename=birdesk-easyfatt.xml",
            ),
            (header::CACHE_CONTROL, "no-store"),
        ],
        a.get_danea_export(&p, &id).await?,
    )
        .into_response())
}
async fn danea_customer_code(
    State(a): App,
    Extension(p): User,
    Path(id): Path<String>,
    Json(input): Json<CodeInput>,
) -> Result<Json<Value>> {
    a.set_danea_customer_code(&p, &id, &input.code).await?;
    Ok(Json(json!({"updated":true})))
}
