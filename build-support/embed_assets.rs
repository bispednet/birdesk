//! Shared by both Rust servers. Embed only the reviewed browser runtime.
use std::{fs, io, path::Path};

const RUNTIME_FILES: &[&str] = &[
    "index.html",
    "track.html",
    "app.js",
    "shop-brand.js",
    "receipt-print.js",
    "auth.js",
    "backups.js",
    "checkout.css",
    "checkout.js",
    "repair-detail.js",
    "repair-detail.css",
    "repair-flow.js",
    "repair-flow.css",
    "repair-work.css",
    "pickup-desk.js",
    "pickup-desk.css",
    "core.js",
    "bindings.js",
    "customers.js",
    "admin.js",
    "inbox.js",
    "i18n.js",
    "theme.js",
    "workspace.js",
    "track.js",
    "style.css",
    "workspace.css",
    "track.css",
];

fn copy_file(source: &Path, target: &Path) -> io::Result<()> {
    let metadata = fs::symlink_metadata(source)?;
    if !metadata.file_type().is_file() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "runtime assets must be regular files",
        ));
    }
    println!("cargo:rerun-if-changed={}", source.display());
    fs::copy(source, target)?;
    Ok(())
}

fn copy_assets(source: &Path, target: &Path) -> io::Result<()> {
    if !fs::symlink_metadata(source)?.file_type().is_dir() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "asset directories cannot be symlinks",
        ));
    }
    fs::create_dir_all(target)?;
    println!("cargo:rerun-if-changed={}", source.display());
    let mut entries = fs::read_dir(source)?.collect::<Result<Vec<_>, _>>()?;
    entries.sort_by_key(|entry| entry.file_name());
    for entry in entries {
        let kind = entry.file_type()?;
        if kind.is_symlink() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "asset symlinks are not allowed",
            ));
        }
        if kind.is_dir() {
            if entry.file_name().to_string_lossy().starts_with('.') {
                continue;
            }
            copy_assets(&entry.path(), &target.join(entry.file_name()))?;
        } else {
            let path = entry.path();
            let ext = path.extension().and_then(|v| v.to_str());
            if matches!(
                ext,
                Some("woff2" | "woff" | "ttf" | "svg" | "png" | "ico" | "jpg" | "jpeg" | "webp")
            ) || entry.file_name() == "OFL.txt"
                || entry.file_name() == "OFL-Barlow.txt"
                || entry.file_name() == "OFL-Montserrat.txt"
            {
                copy_file(&path, &target.join(entry.file_name()))?;
            }
        }
    }
    Ok(())
}

pub fn stage_workspace(source: &Path, destination: &Path) -> io::Result<()> {
    // OUT_DIR belongs to Cargo, never the application's data directory.
    if destination.exists() {
        fs::remove_dir_all(destination)?;
    }
    fs::create_dir_all(destination)?;
    for name in RUNTIME_FILES {
        copy_file(&source.join(name), &destination.join(name))?;
    }
    copy_assets(&source.join("assets"), &destination.join("assets"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dependency_trees_test_outputs_and_secrets_never_enter_binary() {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root =
            std::env::temp_dir().join(format!("birdesk-embed-{}-{unique}", std::process::id()));
        let source = root.join("workspace");
        let target = root.join("staged");
        fs::create_dir_all(source.join("assets")).unwrap();
        fs::create_dir_all(source.join("node_modules/playwright")).unwrap();
        for name in RUNTIME_FILES {
            fs::write(source.join(name), b"runtime").unwrap();
        }
        for name in ["debug.js", "initial-admin.txt", "package.json", ".env"] {
            fs::write(source.join(name), b"must not embed").unwrap();
        }
        fs::write(
            source.join("node_modules/playwright/browser.js"),
            b"dependency",
        )
        .unwrap();
        fs::write(source.join("assets/initial-admin.txt"), b"must not embed").unwrap();
        fs::write(source.join("assets/Inter-Regular.woff2"), b"font fixture").unwrap();
        stage_workspace(&source, &target).unwrap();
        assert!(target.join("auth.js").is_file());
        assert!(target.join("assets/Inter-Regular.woff2").is_file());
        for name in [
            "debug.js",
            "initial-admin.txt",
            "package.json",
            ".env",
            "node_modules",
            "assets/initial-admin.txt",
        ] {
            assert!(!target.join(name).exists(), "{name}");
        }
        fs::remove_dir_all(root).unwrap();
    }
}
