fn main() {
    for name in [
        "LIFE_TAURI_SECURITY_ISOLATED",
        "LIFE_TAURI_SECURITY_ENCRYPTED_ONLY",
        "LIFE_TAURI_SECURITY_ISSUER",
        "LIFE_TAURI_SECURITY_HUB",
        "LIFE_TAURI_SECURITY_UPDATE_TEST",
        "LIFE_TAURI_SECURITY_UPDATE_PUBLIC_KEY",
    ] {
        println!("cargo:rerun-if-env-changed={name}");
    }
    if let Ok(mode) = std::env::var("LIFE_TAURI_SECURITY_ENCRYPTED_ONLY") {
        let issuer = std::env::var("LIFE_TAURI_SECURITY_ISSUER").unwrap_or_default();
        let hub = std::env::var("LIFE_TAURI_SECURITY_HUB").unwrap_or_default();
        assert!(
            mode == "1"
                && issuer.starts_with("https://")
                && hub.starts_with("https://")
                && issuer != hub,
            "Encrypted workspaces require distinct pinned HTTPS origins."
        );
    }
    if std::env::var("LIFE_TAURI_SECURITY_UPDATE_TEST").as_deref() == Ok("1") {
        assert!(
            std::env::var("LIFE_TAURI_SECURITY_ISOLATED").as_deref() == Ok("1")
                && std::env::var("LIFE_TAURI_SECURITY_UPDATE_PUBLIC_KEY")
                    .is_ok_and(|value| !value.is_empty()),
            "The loopback update test requires an isolated pilot and its updater public key."
        );
    }
    if std::env::var("LIFE_TAURI_SECURITY_ISOLATED").as_deref() == Ok("1") {
        assert!(
            std::env::var("LIFE_TAURI_SECURITY_ISSUER").as_deref() == Ok("https://localhost:8790")
                && std::env::var("LIFE_TAURI_SECURITY_HUB").as_deref()
                    == Ok("https://localhost:8791"),
            "Isolated pilots require the local HTTPS issuer and Web app."
        );
    }
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        tauri_build::build();
    }
}
