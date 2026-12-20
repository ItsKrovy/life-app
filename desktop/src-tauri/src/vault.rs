//! Security V2 vault profile shared with the isolated issuer portal.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as BASE64, Engine};
use hkdf::Hkdf;
use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::time::Instant;
use zeroize::Zeroizing;

const PASSWORD_FORMAT: &str = "Life нууц үгээ шалгана уу.";
const KEY_FORMAT: &str = "Life нууц түлхүүрийг LA1-ээр эхэлсэн бүтэн хэлбэрээр оруулна уу.";
pub(crate) const PROFILE_MISMATCH: &str =
    "Life бүртгэлийн серверийн хэлбэр эсвэл бүртгэлийн төлөв тохирохгүй байна.";

const INVALID: &str = "Түлхүүр эсвэл сангийн мэдээлэл тохирохгүй байна.";
pub(crate) const LOCKED: &str = "Түлхүүрийн сан түгжээтэй байна. Дахин нээнэ үү.";
pub(crate) type Key = Zeroizing<[u8; 32]>;

// Only this opaque credential goes into Windows Credential Manager.
// A new login, device, hub or credential wrapper must not reuse it.
pub(crate) fn device_binding(scope: &str, device: &str, response: &Value) -> String {
    let record = &response["vault"];
    let context = serde_json::json!([
        scope,
        device,
        response["salt"],
        record["accountId"],
        record["revision"],
        record["wrappedKey"]
    ]);
    BASE64.encode(Sha256::digest(context.to_string().as_bytes()))
}

pub(crate) fn device_record(binding: &str, key: &Key) -> Zeroizing<String> {
    let mut value = Zeroizing::new(String::with_capacity(binding.len() + 44));
    value.push_str(binding);
    value.push('.');
    BASE64.encode_string(key.as_ref(), &mut value);
    value
}

pub(crate) fn device_open(binding: &str, value: &str) -> Result<Key, String> {
    let (scope, encoded) = value.split_once('.').ok_or(LOCKED)?;
    let mut key = Zeroizing::new([0u8; 32]);
    if scope != binding
        || encoded.len() != 43
        || BASE64
            .decode_slice(encoded, key.as_mut())
            .map_err(|_| LOCKED)?
            != 32
    {
        return Err(LOCKED.into());
    }
    Ok(key)
}

pub(crate) enum Purpose {
    Authentication,
    Unlock,
}

pub(crate) fn derive(
    password: &str,
    key: &str,
    salt: &str,
    purpose: Purpose,
) -> Result<Key, String> {
    let salt = BASE64.decode(salt).map_err(|_| PROFILE_MISMATCH)?;
    if salt.len() != 16 {
        return Err(PROFILE_MISMATCH.into());
    }
    if password.is_empty() || password.len() > 1024 {
        return Err(PASSWORD_FORMAT.into());
    }
    if key.len() != 51 || !key.starts_with("LA1-") {
        return Err(KEY_FORMAT.into());
    }
    let groups: Vec<_> = key[4..].split('-').collect();
    if groups.len() != 8
        || groups.iter().any(|group| {
            group.len() != 5
                || !group
                    .bytes()
                    .all(|byte| byte.is_ascii_digit() || (b'A'..=b'F').contains(&byte))
        })
    {
        return Err(KEY_FORMAT.into());
    }
    let encoded = Zeroizing::new(groups.concat());
    let mut secret = Zeroizing::new([0_u8; 20]);
    for (index, byte) in secret.iter_mut().enumerate() {
        *byte =
            u8::from_str_radix(&encoded[2 * index..2 * index + 2], 16).map_err(|_| KEY_FORMAT)?;
    }
    let mut stretched = Zeroizing::new([0_u8; 32]);
    pbkdf2::pbkdf2_hmac::<Sha256>(password.as_bytes(), &salt, 600_000, stretched.as_mut());
    let mut output = Zeroizing::new([0_u8; 32]);
    Hkdf::<Sha256>::new(Some(secret.as_ref()), stretched.as_ref())
        .expand(
            match purpose {
                Purpose::Authentication => b"life-security-v2/auth/v1",
                Purpose::Unlock => b"life-security-v2/unlock/v1",
            },
            output.as_mut(),
        )
        .map_err(|_| PROFILE_MISMATCH)?;
    Ok(output)
}

pub(crate) fn open(
    response: &Value,
    password: &str,
    secret: &str,
    recovery: &str,
) -> Result<Key, String> {
    let vault = response.get("vault").ok_or(INVALID)?;
    if vault.is_null() {
        return Err("Эхлээд Life Issuer порталд түлхүүрийн сан үүсгэнэ үү.".into());
    }
    let account = vault["accountId"].as_str().ok_or(INVALID)?;
    let id = uuid::Uuid::parse_str(account).map_err(|_| INVALID)?;
    if id.is_nil() || id.to_string() != account {
        return Err(INVALID.into());
    }
    let revision = vault["revision"]
        .as_u64()
        .filter(|n| (1..=i32::MAX as u64).contains(n))
        .ok_or(INVALID)?;
    let salt = response["salt"].as_str().ok_or(INVALID)?;
    let (wrapping, record, version, field) = if recovery.is_empty() {
        (
            derive(password, secret, salt, Purpose::Unlock)?,
            "credential",
            revision,
            "wrappedKey",
        )
    } else {
        if !password.is_empty() || !secret.is_empty() {
            return Err(INVALID.into());
        }
        let encoded = recovery
            .strip_prefix("LV1-")
            .filter(|s| s.len() == 43)
            .ok_or(INVALID)?;
        let mut key = Zeroizing::new([0u8; 32]);
        BASE64
            .decode_slice(encoded, key.as_mut())
            .map_err(|_| INVALID)?;
        (key, "recovery", 1, "recoveryWrappedKey")
    };
    let aad = format!("life-security-v2\n1\nvault-key\n{account}\n{record}\n1\n{version}");
    let wire = vault[field].as_str().ok_or(INVALID)?;
    let mut parts = wire.split('.');
    if parts.next() != Some("1") {
        return Err(INVALID.into());
    }
    let mut iv = [0u8; 12];
    BASE64
        .decode_slice(
            parts.next().filter(|p| p.len() == 16).ok_or(INVALID)?,
            &mut iv,
        )
        .map_err(|_| INVALID)?;
    let mut sealed = Zeroizing::new([0u8; 48]);
    BASE64
        .decode_slice(
            parts.next().filter(|p| p.len() == 64).ok_or(INVALID)?,
            sealed.as_mut(),
        )
        .map_err(|_| INVALID)?;
    if parts.next().is_some() {
        return Err(INVALID.into());
    }
    let cipher =
        LessSafeKey::new(UnboundKey::new(&AES_256_GCM, wrapping.as_ref()).map_err(|_| INVALID)?);
    let bytes = cipher
        .open_in_place(
            Nonce::assume_unique_for_key(iv),
            Aad::from(aad),
            sealed.as_mut(),
        )
        .map_err(|_| INVALID)?;
    let mut key = Zeroizing::new([0u8; 32]);
    key.copy_from_slice(bytes);
    Ok(key)
}

// Only these display fields may cross the settings IPC boundary. The original
// documents, expense notes and heater schedule never leave the Rust side.
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    revision: i32,
    count: Option<usize>,
    last_mnt: Option<f64>,
    #[serde(skip)]
    pub heater: Option<crate::schedule::HeaterSchedule>,
}

// A lock cancels any unlock still waiting for HTTP or the password KDF.
#[derive(Default)]
pub(crate) struct Slot {
    generation: u64,
    active: Option<(Instant, Key)>,
    overview: Option<Overview>,
    account: String,
}

impl Slot {
    pub(crate) fn current(&self, ticket: u64) -> bool {
        self.generation == ticket
    }

    pub(crate) fn lock(&mut self) -> u64 {
        self.generation = self.generation.wrapping_add(1);
        self.active = None;
        self.overview = None;
        self.account.clear();
        self.generation
    }

    pub(crate) fn install(
        &mut self,
        ticket: u64,
        until: Instant,
        key: Key,
        account: String,
    ) -> Result<(), String> {
        if !self.current(ticket) || until <= Instant::now() {
            return Err(LOCKED.into());
        }
        self.account = account;
        self.active = Some((until, key));
        Ok(())
    }

    pub(crate) fn ticket(&mut self) -> Result<(u64, String), String> {
        if !self.unlocked(Instant::now()) {
            return Err(LOCKED.into());
        }
        Ok((self.generation, self.account.clone()))
    }

    pub(crate) fn with_key<T>(
        &mut self,
        ticket: u64,
        task: impl FnOnce(&Key) -> Result<T, String>,
    ) -> Result<T, String> {
        if self.ticket()?.0 != ticket {
            return Err(LOCKED.into());
        }
        let result = task(&self.active.as_ref().ok_or(LOCKED)?.1)?;
        if !self.unlocked(Instant::now()) {
            return Err(LOCKED.into());
        }
        Ok(result)
    }

    pub(crate) fn present(
        &mut self,
        ticket: u64,
        revision: i32,
        verified: &[u8],
    ) -> Result<(), String> {
        if self.ticket()?.0 != ticket {
            return Err(LOCKED.into());
        }
        let rows: Vec<(String, Option<String>)> =
            serde_json::from_slice(verified).map_err(|_| crate::shadow::INVALID)?;
        let document = |path: &str| -> Option<Value> {
            let text = rows.iter().find(|row| row.0 == path)?.1.as_deref()?;
            let mut raw: Value = serde_json::from_str(text).ok()?;
            Some(match raw.get_mut("data") {
                Some(data) => data.take(),
                None => raw,
            })
        };
        let spend = document("spend/data.json");
        let expenses = spend.as_ref().and_then(|s| s["expenses"].as_array());
        let last_mnt = spend
            .as_ref()
            .filter(|s| s["settings"]["currency"] == "MNT")
            .and_then(|_| expenses?.first()?["amount"].as_f64());
        let heater = document("status/data.json").and_then(|s| serde_json::from_value(s).ok());
        self.overview = Some(Overview {
            revision,
            count: expenses.map(Vec::len),
            last_mnt,
            heater,
        });
        Ok(())
    }

    pub(crate) fn overview(&mut self) -> Option<Overview> {
        if !self.unlocked(Instant::now()) {
            return None;
        }
        self.overview.clone()
    }

    pub(crate) fn unlocked(&mut self, now: Instant) -> bool {
        if self.active.as_ref().is_some_and(|(until, _)| *until <= now) {
            self.lock();
        }
        self.active.is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::time::Duration;

    // WebCrypto fixtures from security-v2/vault.ts with artificial, repeated-byte
    // inputs. A credential rotation changed revision 3 only for the first wrapper.
    fn fixture() -> Value {
        serde_json::from_str(include_str!(
            "../../../security-v2/interop/fixtures/vault-access.json"
        ))
        .unwrap()
    }

    #[test]
    fn remembered_key_needs_the_same_session_and_envelope() {
        let mut response = fixture();
        let key = Zeroizing::new([7u8; 32]);
        let binding = device_binding("issuer+hub", "device", &response);
        let record = device_record(&binding, &key);
        assert!(device_open(&binding, &record).unwrap() == key);
        for other in [
            device_binding("issuer+hub", "new", &response),
            device_binding("other", "device", &response),
        ] {
            assert!(device_open(&other, &record).is_err());
        }
        response["vault"]["revision"] = json!(4);
        assert!(device_open(&device_binding("issuer+hub", "device", &response), &record).is_err());
        assert!(device_open(&binding, "invalid").is_err());
    }

    #[test]
    fn webcrypto_credential_and_recovery_open_same_vault() {
        let data = fixture();
        let secret = "LA1".to_owned() + &"-00000".repeat(8);
        let recovery = format!("LV1-{}", BASE64.encode([0u8; 32]));
        let key = open(&data, " тест ", &secret, "").unwrap();
        assert!(*key == [7u8; 32]);
        assert!(open(&data, "", "", &recovery).unwrap() == key);
        assert!(open(&data, "тест", &secret, "").is_err());
        let authentication = derive(
            " тест ",
            &secret,
            data["salt"].as_str().unwrap(),
            Purpose::Authentication,
        )
        .unwrap();
        assert!(
            authentication
                != derive(
                    " тест ",
                    &secret,
                    data["salt"].as_str().unwrap(),
                    Purpose::Unlock
                )
                .unwrap()
        );
    }

    #[test]
    fn missing_vault_bad_inputs_and_substituted_wrappers_fail_closed() {
        let mut data = fixture();
        let recovery = format!("LV1-{}", BASE64.encode([0u8; 32]));
        assert!(open(&json!({"vault": null}), "", "", &recovery).is_err());
        assert!(open(&data, "", "", "").is_err());
        assert!(open(&data, "x", "", &recovery).is_err());
        assert!(open(&data, "", "", &recovery[4..]).is_err());
        assert!(open(&data, "", "", &format!("LV1-{}", BASE64.encode([1u8; 32]))).is_err());
        assert!(open(&data, "", "", &format!("{recovery}=")).is_err());
        data["vault"]["accountId"] = json!("22222222-2222-4333-8444-555555555555");
        assert!(open(&data, "", "", &recovery).is_err());
        data = fixture();
        data["vault"]["recoveryWrappedKey"] = data["vault"]["wrappedKey"].clone();
        assert!(open(&data, "", "", &recovery).is_err());
        data["vault"]["recoveryWrappedKey"] = json!("1.short.bad");
        assert!(open(&data, "", "", &recovery).is_err());
    }

    #[test]
    fn lock_and_expiry_cancel_unfinished_unlocks() {
        let mut slot = Slot::default();
        let now = Instant::now();
        let deadline = now + Duration::from_secs(300);
        let key = || Zeroizing::new([7u8; 32]);
        let stale = slot.lock();
        let fresh = slot.lock();
        assert!(slot.install(stale, deadline, key(), "test".into()).is_err());
        assert!(slot.install(fresh, now, key(), "test".into()).is_err());
        assert!(!slot.unlocked(now));
        slot.install(fresh, deadline, key(), "test".into()).unwrap();
        assert!(slot.unlocked(now));
        assert!(slot.with_key(stale, |_| Ok(())).is_err());
        assert!(slot.with_key(fresh, |_| Ok(())).is_ok());
        let rows = serde_json::to_vec(&[
            ("spend/data.json", r#"{"data":{"settings":{"currency":"MNT"},"expenses":[{"note":"private","amount":1.25}]}}"#),
            ("status/data.json", r#"{"data":{"enabled":false}}"#),
        ]).unwrap();
        assert!(slot.present(stale, 2, &rows).is_err());
        slot.present(fresh, 2, &rows).unwrap();
        let view = slot.overview().unwrap();
        assert!(!view.heater.as_ref().unwrap().enabled);
        assert_eq!(
            serde_json::to_value(view).unwrap(),
            serde_json::json!({"revision":2,"count":1,"lastMnt":1.25})
        );
        assert!(!slot.unlocked(deadline));
        assert!(slot.overview().is_none());
        assert!(slot.install(fresh, deadline, key(), "test".into()).is_err());
        let next = slot.lock();
        slot.install(next, deadline, key(), "test".into()).unwrap();
        slot.lock();
        assert!(!slot.unlocked(now));
    }
}
