//! Client-only OPAQUE adapter for Life's fixed authentication realms.
use argon2::{Algorithm, Argon2, Params, Version};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as BASE64, Engine};
use opaque_ke::{
    ciphersuite::CipherSuite, ClientLogin, ClientLoginFinishParameters, CredentialResponse,
    Identifiers, Ristretto255, TripleDh,
};
use rand_core::OsRng;
use sha2::Sha512;
use zeroize::Zeroizing;

struct Suite;
impl CipherSuite for Suite {
    type OprfCs = Ristretto255;
    type KeyExchange = TripleDh<Ristretto255, Sha512>;
    type Ksf = Argon2<'static>;
}

const STAGING: Identifiers<'static> = Identifiers {
    client: Some(b"fictional"),
    server: Some(b"life-security-v2-staging/opaque-ristretto255-argon2id-v1"),
};
const PRODUCTION: Identifiers<'static> = Identifiers {
    client: Some(b"owner"),
    server: Some(b"life-security-v2-production/opaque-ristretto255-argon2id-v1"),
};

#[derive(Debug)]
pub struct Rejected;

fn authentication_input(authentication: &[u8]) -> Result<Zeroizing<String>, Rejected> {
    if authentication.len() != 32 {
        return Err(Rejected);
    }
    Ok(Zeroizing::new(BASE64.encode(authentication)))
}

pub fn start(authentication: &[u8]) -> Result<Zeroizing<String>, Rejected> {
    let input = authentication_input(authentication)?;
    let started =
        ClientLogin::<Suite>::start(&mut OsRng, input.as_bytes()).map_err(|_| Rejected)?;
    let mut serialized = started.state.serialize();
    let state = Zeroizing::new(BASE64.encode(serialized.as_slice()));
    let result = Zeroizing::new(format!(
        "{}\n{}",
        BASE64.encode(started.message.serialize()),
        state.as_str(),
    ));
    use zeroize::Zeroize;
    serialized.as_mut_slice().zeroize();
    Ok(result)
}

pub fn finish(authentication: &[u8], state: &[u8], response: &[u8]) -> Result<String, Rejected> {
    finish_for(authentication, state, response, STAGING)
}

pub fn finish_production(
    authentication: &[u8],
    state: &[u8],
    response: &[u8],
) -> Result<String, Rejected> {
    finish_for(authentication, state, response, PRODUCTION)
}

fn finish_for(
    authentication: &[u8],
    state: &[u8],
    response: &[u8],
    identifiers: Identifiers<'static>,
) -> Result<String, Rejected> {
    let input = authentication_input(authentication)?;
    if state.len() > 512 || response.len() != 427 {
        return Err(Rejected);
    }
    let state = Zeroizing::new(BASE64.decode(state).map_err(|_| Rejected)?);
    let state = ClientLogin::<Suite>::deserialize(&state).map_err(|_| Rejected)?;
    let response = BASE64.decode(response).map_err(|_| Rejected)?;
    let response = CredentialResponse::deserialize(&response).map_err(|_| Rejected)?;
    let params = Params::new(65_536, 3, 4, None).map_err(|_| Rejected)?;
    let ksf = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let finished = state
        .finish(
            &mut OsRng,
            input.as_bytes(),
            response,
            ClientLoginFinishParameters::new(None, identifiers, Some(&ksf)),
        )
        .map_err(|_| Rejected)?;
    Ok(BASE64.encode(finished.message.serialize()))
}

#[cfg(any(target_os = "android", target_os = "linux"))]
mod java;

#[cfg(target_os = "windows")]
mod windows;
