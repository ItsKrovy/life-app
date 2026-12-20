//! Encrypted workspaces shared with the isolated HTTPS pilot.
use crate::vault::Key;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as BASE64, Engine};
use ring::{
    aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM},
    rand::{SecureRandom, SystemRandom},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use zeroize::Zeroizing;

pub(crate) const INVALID: &str = "Шифрлэсэн хуулбарыг шалгаж чадсангүй.";
const CHUNK: usize = 65_536;

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Shadow {
    version: u8,
    kind: String,
    record_id: String,
    key_epoch: u32,
    pub revision: i32,
    operation_id: String,
    #[serde(deserialize_with = "Deserialize::deserialize")]
    pub previous: Option<String>,
    batch_id: String,
    parts: Vec<String>,
}

fn hash(input: &str) -> String {
    Sha256::digest(input.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn random_id() -> Result<String, String> {
    let mut id = [0u8; 16];
    SystemRandom::new().fill(&mut id).map_err(|_| INVALID)?;
    Ok(id.iter().map(|b| format!("{b:02x}")).collect())
}

pub(crate) fn validate(bytes: &[u8]) -> Result<(), String> {
    let paths: Vec<&str> =
        serde_json::from_str(include_str!("../../../security-v2/shadow-paths.json"))
            .map_err(|_| INVALID)?;
    let rows: Vec<(String, Option<String>)> = serde_json::from_slice(bytes).map_err(|_| INVALID)?;
    if rows.len() != paths.len()
        || rows.iter().zip(paths).any(|((path, text), expected)| {
            path != expected
                || text
                    .as_ref()
                    .is_some_and(|s| serde_json::from_str::<serde::de::IgnoredAny>(s).is_err())
        })
    {
        return Err(INVALID.into());
    }
    Ok(())
}

impl Shadow {
    pub fn is_private(&self) -> bool {
        self.record_id == "life-private"
    }

    pub fn digest(&self) -> String {
        hash(&self.parts.join("\n"))
    }

    fn aad(&self, account: &str, index: usize) -> Aad<String> {
        let id = hash(&format!(
            "life-shadow\n1\nworkspace\n{}\n{}\n{}\n{}\n{}\n{}",
            self.record_id,
            self.operation_id,
            self.previous.as_deref().unwrap_or("-"),
            self.batch_id,
            index,
            self.parts.len()
        ));
        Aad::from(format!(
            "life-security-v2\n1\ndocument\n{account}\n{id}\n1\n{}",
            self.revision
        ))
    }

    pub fn seal(
        key: &Key,
        account: &str,
        bytes: &[u8],
        parent: Option<&Self>,
    ) -> Result<Self, String> {
        if parent.is_some_and(Self::is_private) || bytes.is_empty() || bytes.len() > CHUNK * 64 {
            return Err(INVALID.into());
        }
        let cipher =
            LessSafeKey::new(UnboundKey::new(&AES_256_GCM, key.as_ref()).map_err(|_| INVALID)?);
        let mut next = Self {
            version: 1,
            kind: "workspace".into(),
            record_id: "life".into(),
            key_epoch: 1,
            revision: parent
                .map_or(0, |p| p.revision)
                .checked_add(1)
                .ok_or(INVALID)?,
            operation_id: random_id()?,
            previous: parent.map(Self::digest),
            batch_id: random_id()?,
            parts: vec![String::new(); bytes.len().div_ceil(CHUNK)],
        };
        for (i, part) in bytes.chunks(CHUNK).enumerate() {
            let mut iv = [0; 12];
            SystemRandom::new().fill(&mut iv).map_err(|_| INVALID)?;
            let mut buffer = Zeroizing::new(part.to_vec());
            cipher
                .seal_in_place_append_tag(
                    Nonce::assume_unique_for_key(iv),
                    next.aad(account, i),
                    &mut *buffer,
                )
                .map_err(|_| INVALID)?;
            next.parts[i] = format!("1.{}.{}", BASE64.encode(iv), BASE64.encode(&*buffer));
        }
        Ok(next)
    }

    pub fn open(&self, key: &Key, account: &str) -> Result<Zeroizing<Vec<u8>>, String> {
        let hex = |s: &str, len| {
            s.len() == len
                && s.bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        };
        if self.version != 1
            || self.kind != "workspace"
            || (self.record_id != "life" && !self.is_private())
            || self.key_epoch != 1
            || self.revision < 1
            || !(1..=64).contains(&self.parts.len())
            || !hex(&self.batch_id, 32)
            || !(16..=100).contains(&self.operation_id.len())
            || !self
                .operation_id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            || (self.revision == 1) != self.previous.is_none()
            || self.previous.as_ref().is_some_and(|p| !hex(p, 64))
        {
            return Err(INVALID.into());
        }
        let cipher =
            LessSafeKey::new(UnboundKey::new(&AES_256_GCM, key.as_ref()).map_err(|_| INVALID)?);
        let mut output = Zeroizing::new(Vec::with_capacity(self.parts.len() * CHUNK));
        let mut seen = HashSet::new();
        for (i, part) in self.parts.iter().enumerate() {
            if part.len() > 87_422 {
                return Err(INVALID.into());
            }
            let mut fields = part.split('.');
            if fields.next() != Some("1") {
                return Err(INVALID.into());
            }
            let iv: [u8; 12] = BASE64
                .decode(fields.next().ok_or(INVALID)?)
                .map_err(|_| INVALID)?
                .try_into()
                .map_err(|_| INVALID)?;
            let mut buffer = Zeroizing::new(
                BASE64
                    .decode(fields.next().ok_or(INVALID)?)
                    .map_err(|_| INVALID)?,
            );
            if fields.next().is_some()
                || !seen.insert(iv)
                || !(17..=CHUNK + 16).contains(&buffer.len())
                || (i + 1 < self.parts.len() && buffer.len() != CHUNK + 16)
            {
                return Err(INVALID.into());
            }
            output.extend_from_slice(
                cipher
                    .open_in_place(
                        Nonce::assume_unique_for_key(iv),
                        self.aad(account, i),
                        &mut buffer,
                    )
                    .map_err(|_| INVALID)?,
            );
        }
        Ok(output)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cross_read_and_reject_substituted_parts() {
        let account = "11111111-2222-4333-8444-555555555555";
        let key = Zeroizing::new([7; 32]);
        let fixture: Shadow = serde_json::from_str(include_str!(
            "../../../security-v2/interop/fixtures/shadow.json"
        ))
        .unwrap();
        assert_eq!(
            &*fixture.open(&key, account).unwrap(),
            "Life · туршилт".as_bytes()
        );
        let private: Shadow = serde_json::from_str(include_str!(
            "../../../security-v2/interop/fixtures/shadow-private.json"
        ))
        .unwrap();
        assert!(private.is_private());
        assert_eq!(
            &*private.open(&key, account).unwrap(),
            "Life · private".as_bytes()
        );
        assert!(Shadow::seal(&key, account, b"mirror", Some(&private)).is_err());
        let mut stale = private.clone();
        stale.record_id = "life".into();
        assert!(stale.open(&key, account).is_err());
        let paths: Vec<String> =
            serde_json::from_str(include_str!("../../../security-v2/shadow-paths.json")).unwrap();
        let rows: Vec<_> = paths
            .iter()
            .map(|path| (path, Some(format!("{{\"test\":\"{}\"}}", "a".repeat(8000)))))
            .collect();
        let input = serde_json::to_vec(&rows).unwrap();
        validate(&input).unwrap();
        let mut next = Shadow::seal(&key, account, &input, Some(&fixture)).unwrap();
        assert_eq!(&*next.open(&key, account).unwrap(), &input);
        assert!(next.open(&key, "other").is_err());
        next.parts.swap(0, 1);
        assert!(next.open(&key, account).is_err());
        next.parts.swap(0, 1);
        next.parts.pop();
        assert!(next.open(&key, account).is_err());
    }
}
