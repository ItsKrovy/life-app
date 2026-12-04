//! Native protocol compatibility probe for fictional test credentials only.
use std::io::{self, BufRead, Write};

use argon2::{Algorithm, Argon2, Params, Version};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use opaque_ke::ciphersuite::CipherSuite;
use opaque_ke::{
    ClientLogin, ClientLoginFinishParameters, ClientRegistration,
    ClientRegistrationFinishParameters, CredentialResponse, Identifiers, RegistrationResponse,
    Ristretto255, TripleDh,
};
use rand_core::OsRng;
use sha2::Sha512;
use zeroize::Zeroizing;

struct LabSuite;
impl CipherSuite for LabSuite {
    type OprfCs = Ristretto255;
    type KeyExchange = TripleDh<Ristretto255, Sha512>;
    type Ksf = Argon2<'static>;
}

fn exchange() -> Result<(), Box<dyn std::error::Error>> {
    let stdin = io::stdin();
    let mut lines = stdin.lock().lines();
    let operation = lines.next().transpose()?.ok_or("Missing operation")?;
    let input = Zeroizing::new(lines.next().transpose()?.ok_or("Missing fictional input")?);
    if URL_SAFE_NO_PAD.decode(input.as_bytes())?.len() != 32 {
        return Err("Invalid test input".into());
    }
    let ids = Identifiers {
        client: Some(b"fictional"),
        server: Some(b"life-security-v2-lab/opaque-ristretto255-argon2id-v1"),
    };
    let ksf = Argon2::new(
        Algorithm::Argon2id,
        Version::V0x13,
        Params::new(65_536, 3, 4, None)?,
    );
    let mut output = io::stdout().lock();
    let mut respond = |request: &[u8]| -> Result<Vec<u8>, Box<dyn std::error::Error>> {
        writeln!(output, "{}", URL_SAFE_NO_PAD.encode(request))?;
        output.flush()?;
        let response = lines.next().transpose()?.ok_or("Missing server response")?;
        Ok(URL_SAFE_NO_PAD.decode(response)?)
    };
    let final_message = match operation.as_str() {
        "register" => {
            let start = ClientRegistration::<LabSuite>::start(&mut OsRng, input.as_bytes())?;
            let response =
                RegistrationResponse::deserialize(&respond(&start.message.serialize())?)?;
            let finish = start.state.finish(
                &mut OsRng,
                input.as_bytes(),
                response,
                ClientRegistrationFinishParameters::new(ids, Some(&ksf)),
            )?;
            URL_SAFE_NO_PAD.encode(finish.message.serialize())
        }
        "login" => {
            let start = ClientLogin::<LabSuite>::start(&mut OsRng, input.as_bytes())?;
            let response = CredentialResponse::deserialize(&respond(&start.message.serialize())?)?;
            let finish = start.state.finish(
                &mut OsRng,
                input.as_bytes(),
                response,
                ClientLoginFinishParameters::new(None, ids, Some(&ksf)),
            )?;
            URL_SAFE_NO_PAD.encode(finish.message.serialize())
        }
        "login-production" => {
            let key = Zeroizing::new(URL_SAFE_NO_PAD.decode(input.as_bytes())?);
            let started = life_security_pake::start(&key).map_err(|_| "Native start rejected")?;
            let (wire, state) = started
                .split_once('\n')
                .ok_or("Missing native OPAQUE state")?;
            writeln!(output, "{wire}")?;
            output.flush()?;
            let response = lines.next().transpose()?.ok_or("Missing server response")?;
            life_security_pake::finish_production(&key, state.as_bytes(), response.as_bytes())
                .map_err(|_| "Native finish rejected")?
        }
        _ => return Err("Unknown operation".into()),
    };
    writeln!(output, "{final_message}")?;
    Ok(())
}

fn main() -> std::process::ExitCode {
    match exchange() {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(_) => {
            eprintln!("Fictional OPAQUE exchange failed");
            std::process::ExitCode::FAILURE
        }
    }
}
