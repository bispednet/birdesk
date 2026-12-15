fn main() {
    #[cfg(windows)]
    {
        use std::io::Write;
        let mut res = winres::WindowsResource::new();
        println!("cargo:rerun-if-env-changed=BIRDESK_APP_VERSION");
        println!("cargo:rerun-if-env-changed=BIRDESK_WINDOWS_VERSION");
        println!("cargo:rerun-if-changed=../../res/icon.ico");
        println!("cargo:rerun-if-changed=../../res/manifest.xml");
        println!("cargo:rerun-if-changed=Cargo.toml");
        println!("cargo:rerun-if-changed=data.bin");
        println!("cargo:rerun-if-changed=app_metadata.toml");
        if let Ok(numeric) = std::env::var("BIRDESK_WINDOWS_VERSION") {
            let version = std::env::var("BIRDESK_APP_VERSION").expect("missing suite version");
            assert!(
                !version.is_empty()
                    && version
                        .bytes()
                        .all(|b| { b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'+') })
            );
            let mut parts = numeric.split('.');
            let mut fixed = 0u64;
            for _ in 0..4 {
                let part = parts.next().expect("missing Windows version component");
                fixed = (fixed << 16)
                    | u64::from(part.parse::<u16>().expect("invalid Windows version"));
            }
            assert!(
                parts.next().is_none(),
                "too many Windows version components"
            );
            res.set("FileVersion", &version)
                .set("ProductVersion", &version)
                .set_version_info(winres::VersionInfo::FILEVERSION, fixed)
                .set_version_info(winres::VersionInfo::PRODUCTVERSION, fixed);
        }
        res.set_icon("../../res/icon.ico")
            .set_language(winapi::um::winnt::MAKELANGID(
                winapi::um::winnt::LANG_ENGLISH,
                winapi::um::winnt::SUBLANG_ENGLISH_US,
            ))
            .set_manifest_file("../../res/manifest.xml");
        match res.compile() {
            Err(e) => {
                write!(std::io::stderr(), "{}", e).unwrap();
                std::process::exit(1);
            }
            Ok(_) => {}
        }
    }
}
