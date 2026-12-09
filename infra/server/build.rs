#[path = "../../build-support/embed_assets.rs"]
mod embed_assets;

fn main() {
    let manifest = std::path::PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").unwrap());
    let destination =
        std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("smartassist-assets");
    embed_assets::stage_workspace(&manifest.join("../../smartassist/workspace"), &destination)
        .expect("stage SmartAssist browser runtime");
}
