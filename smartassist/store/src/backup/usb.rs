//! Removable Windows volumes only. A path or drive letter from a browser is never used for I/O.
use super::{digest, StoreConfig};
use anyhow::{ensure, Result};
use serde::Serialize;
use std::{
    fs,
    io::{Read, Write},
    path::PathBuf,
};

#[derive(Serialize)]
pub(super) struct Medium {
    pub id: String,
    pub label: String,
    #[serde(skip)]
    pub(super) root: PathBuf,
}

#[cfg(not(windows))]
pub(super) fn available(_cfg: &StoreConfig) -> Vec<Medium> {
    Vec::new()
}

#[cfg(windows)]
pub(super) fn available(cfg: &StoreConfig) -> Vec<Medium> {
    use windows_sys::Win32::{
        Storage::FileSystem::{
            GetDriveTypeW, GetLogicalDrives, GetVolumeInformationW,
            GetVolumeNameForVolumeMountPointW,
        },
        System::WindowsProgramming::DRIVE_REMOVABLE,
    };
    // SAFETY: no parameters; the result is a bit mask, not a handle.
    let mask = unsafe { GetLogicalDrives() };
    let data = cfg.data_dir.to_string_lossy().to_ascii_uppercase();
    let mut list = vec![];
    for (n, letter) in ('A'..='Z').enumerate() {
        if mask & (1 << n) == 0 {
            continue;
        }
        let label = format!("{letter}:");
        if data.trim_start_matches(r"\\?\").starts_with(&label) {
            continue;
        }
        let root = [letter as u16, 58, 92, 0];
        let mut guid = [0u16; 64];
        // SAFETY: root is a NUL-terminated drive root, and guid is an in-bounds UTF-16 output buffer.
        if unsafe { GetDriveTypeW(root.as_ptr()) } != DRIVE_REMOVABLE
            || unsafe {
                GetVolumeNameForVolumeMountPointW(
                    root.as_ptr(),
                    guid.as_mut_ptr(),
                    guid.len() as u32,
                )
            } == 0
        {
            continue;
        }
        let Some(end) = guid.iter().position(|v| *v == 0) else {
            continue;
        };
        let Ok(path) = String::from_utf16(&guid[..end]) else {
            continue;
        };
        let Some(uid) = path
            .strip_prefix(r"\\?\Volume{")
            .and_then(|v| v.strip_suffix("}\\"))
        else {
            continue;
        };
        if uuid::Uuid::parse_str(uid).is_err() {
            continue;
        }
        let mut serial = 0;
        // SAFETY: use only the NUL-terminated volume name from Windows. Optional outputs are null.
        if unsafe {
            GetVolumeInformationW(
                guid.as_ptr(),
                std::ptr::null_mut(),
                0,
                &mut serial,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                0,
            )
        } == 0
        {
            continue;
        }
        let id =
            crate::crypto::keyed_digest(&cfg.secret_key, &format!("usb-volume:{uid}:{serial}"));
        list.push(Medium {
            id,
            label,
            root: PathBuf::from(path),
        });
    }
    list
}
fn checked_dir(medium: &Medium) -> Result<PathBuf> {
    let dir = medium.root.join("SmartAssist-Backups");
    match fs::create_dir(&dir) {
        Ok(()) => (),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => (),
        Err(e) => return Err(e.into()),
    }
    let metadata = dir.symlink_metadata()?;
    ensure!(metadata.file_type().is_dir());
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        ensure!(
            metadata.file_attributes()
                & windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT
                == 0
        );
    }
    Ok(dir)
}
fn verify(path: &std::path::Path, bytes: &[u8]) -> Result<()> {
    let info = path.symlink_metadata()?;
    ensure!(info.is_file() && info.len() == bytes.len() as u64);
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        ensure!(
            info.file_attributes()
                & windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT
                == 0
        );
    }
    let mut copy = Vec::with_capacity(bytes.len());
    fs::File::open(path)?
        .take(bytes.len() as u64 + 1)
        .read_to_end(&mut copy)?;
    ensure!(digest(&copy) == digest(bytes));
    Ok(())
}
pub(super) fn save(target: &Medium, at: i64, bytes: &[u8]) -> Result<()> {
    ensure!(bytes.starts_with(b"BIRDESK_BSA_V1\0\0"));
    let dir = checked_dir(target)?;
    let when = chrono::DateTime::from_timestamp(at, 0).ok_or_else(|| anyhow::anyhow!("date"))?;
    let path = dir.join(format!(
        "SmartAssist-{}Z-{}.bsa",
        when.format("%Y%m%d-%H%M%S"),
        &digest(bytes)[..12]
    ));
    if !path.try_exists()? {
        let mut tmp = tempfile::Builder::new()
            .prefix(".SmartAssist-")
            .suffix(".part")
            .tempfile_in(&dir)?;
        tmp.write_all(bytes)?;
        tmp.as_file().sync_all()?;
        ensure!(checked_dir(target)? == dir);
        tmp.persist_noclobber(&path)?.sync_all()?;
    }
    verify(&path, bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn synthetic_volume_never_replaces_files_and_detects_a_changed_copy() {
        let dir = tempfile::tempdir().unwrap();
        let m = Medium {
            id: "dummy".into(),
            label: "X:".into(),
            root: dir.path().into(),
        };
        let data = b"BIRDESK_BSA_V1\0\0synthetic";
        assert!(save(&m, 2, b"not-an-archive").is_err());
        save(&m, 2, data).unwrap();
        save(&m, 2, data).unwrap();
        let entries: Vec<_> = fs::read_dir(checked_dir(&m).unwrap()).unwrap().collect();
        assert_eq!(entries.len(), 1);
        let path = entries[0].as_ref().unwrap().path();
        fs::write(&path, vec![42; data.len()]).unwrap();
        assert!(save(&m, 2, data).is_err());
        assert_eq!(fs::read(path).unwrap(), vec![42; data.len()]);
    }
}
