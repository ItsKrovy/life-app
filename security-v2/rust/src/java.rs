use std::ptr;

use jni::{
    errors::ThrowRuntimeExAndDefault,
    jni_str,
    objects::{JByteArray, JClass, JString},
    sys::jstring,
    Env, EnvUnowned,
};
use zeroize::Zeroizing;

fn reply(env: &mut Env, value: Result<impl AsRef<str>, super::Rejected>) -> jstring {
    match value {
        Ok(value) => {
            JString::from_str(env, value.as_ref()).map_or(ptr::null_mut(), |s| s.into_raw())
        }
        Err(_) => {
            let _ = env.throw_new(
                jni_str!("java/lang/SecurityException"),
                jni_str!("OPAQUE authentication failed"),
            );
            ptr::null_mut()
        }
    }
}

#[no_mangle]
pub extern "system" fn Java_life_security_stage_NativePake_start(
    mut env: EnvUnowned,
    _: JClass,
    authentication: JByteArray,
) -> jstring {
    env.with_env(|env| {
        let result = env
            .convert_byte_array(authentication)
            .map(Zeroizing::new)
            .map_err(|_| super::Rejected)
            .and_then(|authentication| super::start(&authentication));
        Ok::<_, jni::errors::Error>(reply(env, result))
    })
    .resolve::<ThrowRuntimeExAndDefault>()
}

#[no_mangle]
pub extern "system" fn Java_life_security_stage_NativePake_finish(
    env: EnvUnowned,
    _: JClass,
    authentication: JByteArray,
    state: JString,
    response: JString,
) -> jstring {
    finish(env, authentication, state, response, super::finish)
}

#[no_mangle]
pub extern "system" fn Java_life_android_security_NativePake_start(
    env: EnvUnowned,
    class: JClass,
    authentication: JByteArray,
) -> jstring {
    Java_life_security_stage_NativePake_start(env, class, authentication)
}

#[no_mangle]
pub extern "system" fn Java_life_android_security_NativePake_finish(
    env: EnvUnowned,
    _: JClass,
    authentication: JByteArray,
    state: JString,
    response: JString,
) -> jstring {
    finish(
        env,
        authentication,
        state,
        response,
        super::finish_production,
    )
}

type Finish = fn(&[u8], &[u8], &[u8]) -> Result<String, super::Rejected>;

fn finish(
    mut env: EnvUnowned,
    authentication: JByteArray,
    state: JString,
    response: JString,
    exchange: Finish,
) -> jstring {
    env.with_env(|env| {
        let result = (|| {
            let authentication = Zeroizing::new(
                env.convert_byte_array(authentication)
                    .map_err(|_| super::Rejected)?,
            );
            let state = Zeroizing::new(state.try_to_string(env).map_err(|_| super::Rejected)?);
            let response = response.try_to_string(env).map_err(|_| super::Rejected)?;
            exchange(&authentication, state.as_bytes(), response.as_bytes())
        })();
        Ok::<_, jni::errors::Error>(reply(env, result))
    })
    .resolve::<ThrowRuntimeExAndDefault>()
}
