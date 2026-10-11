use keyring::Entry;
use serde::{de::DeserializeOwned, Serialize};
use std::{fs, path::Path};

pub fn read<T: DeserializeOwned + Default>(path: &Path) -> T {
    fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

pub fn write<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(value).map_err(|_| "Could not save desktop settings.")?;
    let temporary = path.with_extension("tmp");
    fs::write(&temporary, bytes).map_err(|_| "Could not write desktop settings.")?;
    fs::rename(temporary, path).map_err(|_| "Could not replace desktop settings.".to_owned())
}

fn entry(account: &str) -> Result<Entry, String> {
    Entry::new("life.desktop", account)
        .map_err(|_| "Windows Credential Manager is unavailable.".into())
}
pub fn get_secret(account: &str) -> Option<String> {
    entry(account).ok()?.get_password().ok()
}
pub fn set_secret(account: &str, secret: &str) -> Result<(), String> {
    entry(account)?
        .set_password(secret)
        .map_err(|_| "Could not save the secret in Windows Credential Manager.".into())
}
pub fn forget_secret(account: &str) -> Result<(), String> {
    match entry(account)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("Could not remove the secret from Windows Credential Manager.".into()),
    }
}

pub fn mobile_account(server: &str) -> String {
    format!("mobile:{server}")
}
