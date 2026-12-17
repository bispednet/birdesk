//! Workshop identity belongs to the archive. Keep unset separate from
//! explicitly cleared settings, including when a legacy client edits the shop.
use crate::{Error, Result, ShopConfig, SmartAssist};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use sqlx::{Row, SqliteConnection};
use std::io::Cursor;

const LOGO_PREFIX: &str = "data:image/png;base64,";
const MAX_LOGO_BYTES: usize = 96 * 1024;
const MAX_WIDTH: u32 = 640;
const MAX_HEIGHT: u32 = 320;

fn valid_logo(value: &str) -> Option<()> {
    let payload = value.strip_prefix(LOGO_PREFIX)?;
    if payload.len() > MAX_LOGO_BYTES.div_ceil(3) * 4 {
        return None;
    }
    let bytes = STANDARD.decode(payload).ok()?;
    if bytes.len() > MAX_LOGO_BYTES {
        return None;
    }
    let mut input = Cursor::new(bytes.as_slice());
    // Validate the actual image, including the compressed pixels, checksums
    // and end marker. Do not inflate embedded profiles or text.
    let mut options = png::DecodeOptions::default();
    options.set_ignore_checksums(false);
    options.set_skip_ancillary_crc_failures(false);
    options.set_ignore_text_chunk(true);
    options.set_ignore_iccp_chunk(true);
    let mut decoder = png::Decoder::new_with_options(&mut input, options);
    decoder.set_limits(png::Limits {
        bytes: 4 * 1024 * 1024,
    });
    let mut reader = decoder.read_info().ok()?;
    let info = reader.info();
    if !(1..=MAX_WIDTH).contains(&info.width)
        || !(1..=MAX_HEIGHT).contains(&info.height)
        || info.animation_control.is_some()
    {
        return None;
    }
    let size = reader.output_buffer_size()?;
    if size > (MAX_WIDTH * MAX_HEIGHT * 8) as usize {
        return None;
    }
    reader.next_frame(&mut vec![0; size]).ok()?;
    reader.finish().ok()?;
    drop(reader);
    (input.position() == bytes.len() as u64).then_some(())
}

fn valid_url(value: &str) -> bool {
    if value.is_empty() {
        return true;
    }
    if value.len() > 2048
        || value
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || c == '\\')
    {
        return false;
    }
    // Reject malformed authorities and userinfo even when the URL parser
    // would silently repair the slashes or drop an empty username.
    let Some((scheme, rest)) = value.split_once("://") else {
        return false;
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    scheme.eq_ignore_ascii_case("https")
        && !authority.is_empty()
        && !authority.contains('@')
        && reqwest::Url::parse(value).is_ok_and(|url| url.has_host())
}

impl ShopConfig {
    pub(crate) fn take_branding(&mut self) -> Self {
        Self {
            logo_data_url: self.logo_data_url.take(),
            website_url: self.website_url.take(),
            support_url: self.support_url.take(),
            terms_url: self.terms_url.take(),
            pickup_notice: self.pickup_notice.take(),
            ..Default::default()
        }
    }

    fn has_branding(&self) -> bool {
        self.logo_data_url.is_some()
            || self.website_url.is_some()
            || self.support_url.is_some()
            || self.terms_url.is_some()
            || self.pickup_notice.is_some()
    }

    fn validate_branding(&self) -> Result<()> {
        if self
            .logo_data_url
            .as_deref()
            .is_some_and(|value| !value.is_empty() && valid_logo(value).is_none())
        {
            return Err(Error::Validation(
                "Scegli un logo PNG statico fino a 640 × 320 pixel e 96 KiB.".into(),
            ));
        }
        for url in [&self.website_url, &self.support_url, &self.terms_url]
            .into_iter()
            .flatten()
        {
            if !valid_url(url) {
                return Err(Error::Validation(
                    "Inserisci un indirizzo HTTPS valido, senza credenziali o spazi.".into(),
                ));
            }
        }
        if self.pickup_notice.as_deref().is_some_and(|text| {
            text.chars().count() > 500
                || text
                    .chars()
                    .any(|c| c.is_control() && !matches!(c, '\r' | '\n' | '\t'))
        }) {
            return Err(Error::Validation(
                "Controlla l’avviso di ritiro. Sono ammessi fino a 500 caratteri.".into(),
            ));
        }
        Ok(())
    }

    pub(crate) async fn load_branding(&mut self, db: &mut SqliteConnection) -> Result<()> {
        if let Some(row) = sqlx::query("SELECT * FROM shop_branding WHERE id=1")
            .fetch_optional(db)
            .await?
        {
            self.logo_data_url = row.try_get("logo_data_url")?;
            self.website_url = row.try_get("website_url")?;
            self.support_url = row.try_get("support_url")?;
            self.terms_url = row.try_get("terms_url")?;
            self.pickup_notice = row.try_get("pickup_notice")?;
        }
        Ok(())
    }

    pub(crate) async fn save_branding(&self, db: &mut SqliteConnection) -> Result<()> {
        if !self.has_branding() {
            return Ok(());
        }
        self.validate_branding()?;
        sqlx::query(
            "INSERT INTO shop_branding(id,logo_data_url,website_url,support_url,terms_url,pickup_notice)
             VALUES(1,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
             logo_data_url=COALESCE(excluded.logo_data_url,shop_branding.logo_data_url),
             website_url=COALESCE(excluded.website_url,shop_branding.website_url),
             support_url=COALESCE(excluded.support_url,shop_branding.support_url),
             terms_url=COALESCE(excluded.terms_url,shop_branding.terms_url),
             pickup_notice=COALESCE(excluded.pickup_notice,shop_branding.pickup_notice)",
        )
        .bind(&self.logo_data_url)
        .bind(&self.website_url)
        .bind(&self.support_url)
        .bind(&self.terms_url)
        .bind(&self.pickup_notice)
        .execute(db)
        .await?;
        Ok(())
    }
}

fn vat_key(value: &str) -> &str {
    let value = value.trim();
    if value.len() == 13
        && value.get(..2).is_some_and(|s| s.eq_ignore_ascii_case("IT"))
        && value[2..].bytes().all(|c| c.is_ascii_digit())
    {
        &value[2..]
    } else {
        value
    }
}

// Explicit public projection. This is intentionally independent of ShopConfig
// so adding private fields to the shop never exposes them at sign-in.
#[derive(Default, Serialize)]
pub(crate) struct PublicIdentity {
    name: String,
    tagline: String,
    logo_data_url: String,
    website_url: String,
    support_url: String,
    terms_url: String,
}

impl SmartAssist {
    pub(crate) async fn public_identity(&self) -> Result<PublicIdentity> {
        let mut tx = self.pool.begin().await?;
        let (name, tagline, has_branding) = sqlx::query_as::<_, (String, String, bool)>(
            "SELECT COALESCE(name,''),COALESCE(tagline,''),
             EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='shop_branding')
             FROM shop_config WHERE id=1",
        )
        .fetch_one(&mut *tx)
        .await?;
        let mut identity = PublicIdentity {
            name,
            tagline,
            ..Default::default()
        };
        // Historical read-only archives may not have a branding table yet.
        if has_branding {
            if let Some(row) = sqlx::query(
                "SELECT logo_data_url,website_url,support_url,terms_url FROM shop_branding WHERE id=1",
            )
            .fetch_optional(&mut *tx)
            .await?
            {
                let url = |key: &str| -> Result<String> {
                    Ok(row.try_get::<Option<String>, _>(key)?.filter(|s| valid_url(s)).unwrap_or_default())
                };
                identity.website_url = url("website_url")?;
                identity.support_url = url("support_url")?;
                identity.terms_url = url("terms_url")?;
                identity.logo_data_url = row.try_get::<Option<String>, _>("logo_data_url")?
                    .filter(|s| valid_logo(s).is_some()).unwrap_or_default();
            }
        }
        tx.commit().await?;
        Ok(identity)
    }

    /// Only call on the isolated staging archive, under the Store maintenance lease.
    /// An existing archive takes precedence even if its owner removed the logo.
    pub async fn prepare_restored_branding(&self, previous: &Self) -> Result<()> {
        let incoming = self.shop_config().await?;
        if incoming.has_branding() {
            return incoming.validate_branding();
        }
        let vat = vat_key(&incoming.vat);
        if !vat.is_empty() {
            let current = previous.shop_config().await?;
            if vat_key(&current.vat) == vat {
                let mut connection = self.pool.acquire().await?;
                current.save_branding(&mut connection).await?;
            }
        }
        Ok(())
    }
}
