//! The private key is persisted only by the native Windows credential store.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as BASE64, Engine};
use ring::{
    rand::SystemRandom,
    signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_ASN1_SIGNING},
};
use zeroize::Zeroizing;

const INVALID: &str = "Төхөөрөмжийн түлхүүрийг ашиглаж чадсангүй.";
const SPKI: &[u8] = &[
    0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a,
    0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
];

pub(crate) struct Device(EcdsaKeyPair);

impl Device {
    pub(crate) fn generate() -> Result<Zeroizing<String>, String> {
        let pkcs8 =
            EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, &SystemRandom::new())
                .map_err(|_| INVALID)?;
        Ok(Zeroizing::new(BASE64.encode(pkcs8.as_ref())))
    }

    pub(crate) fn load(value: &str) -> Result<Self, String> {
        let bytes = Zeroizing::new(BASE64.decode(value).map_err(|_| INVALID)?);
        EcdsaKeyPair::from_pkcs8(
            &ECDSA_P256_SHA256_ASN1_SIGNING,
            &bytes,
            &SystemRandom::new(),
        )
        .map(Self)
        .map_err(|_| INVALID.into())
    }

    pub(crate) fn public_key(&self) -> String {
        BASE64.encode([SPKI, self.0.public_key().as_ref()].concat())
    }

    pub(crate) fn sign(&self, action: &str, challenge: &str) -> Result<String, String> {
        let message = Zeroizing::new(format!("device-key:tauri:{action}:{challenge}"));
        let signature = self
            .0
            .sign(&SystemRandom::new(), message.as_bytes())
            .map_err(|_| INVALID)?;
        Ok(BASE64.encode(signature.as_ref()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{UnparsedPublicKey, ECDSA_P256_SHA256_ASN1};

    #[test]
    fn persisted_key_binds_action_and_platform() {
        let saved = Device::generate().unwrap();
        let initial = Device::load(&saved).unwrap();
        let restored = Device::load(&saved).unwrap();
        assert_eq!(initial.public_key(), restored.public_key());
        let wire = BASE64.decode(initial.public_key()).unwrap();
        assert_eq!(wire.len(), 91);
        assert_eq!(wire[26], 4);
        let public = UnparsedPublicKey::new(&ECDSA_P256_SHA256_ASN1, &wire[26..]);
        for action in ["trust", "resume", "forget"] {
            let signature = BASE64
                .decode(restored.sign(action, "challenge").unwrap())
                .unwrap();
            public
                .verify(
                    format!("device-key:tauri:{action}:challenge").as_bytes(),
                    &signature,
                )
                .unwrap();
            assert!(public
                .verify(b"device-key:windows:resume:challenge", &signature)
                .is_err());
            assert!(public
                .verify(b"device-key:tauri:resume:different", &signature)
                .is_err());
        }
        assert!(Device::load("invalid").is_err());
        assert_ne!(
            initial.public_key(),
            Device::load(&Device::generate().unwrap())
                .unwrap()
                .public_key()
        );
    }
}
