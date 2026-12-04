use std::ptr;

use jni::{
    objects::{JByteArray, JClass, JString},
    sys::jstring,
    JNIEnv,
};
use zeroize::Zeroizing;

fn reply(mut env: JNIEnv, value: Result<impl AsRef<str>, super::Rejected>) -> jstring {
    match value {
        Ok(value) => env
            .new_string(value.as_ref())
            .map_or(ptr::null_mut(), |s| s.into_raw()),
        Err(_) => {
            let _ = env.throw_new(
                "java/lang/SecurityException",
                "OPAQUE authentication failed",
            );
            ptr::null_mut()
        }
    }
}

#[no_mangle]
pub extern "system" fn Java_life_security_stage_NativePake_start(
    env: JNIEnv,
    _: JClass,
    authentication: JByteArray,
) -> jstring {
    let result = env
        .convert_byte_array(authentication)
        .map(Zeroizing::new)
        .map_err(|_| super::Rejected)
        .and_then(|authentication| super::start(&authentication));
    reply(env, result)
}

#[no_mangle]
pub extern "system" fn Java_life_security_stage_NativePake_finish(
    mut env: JNIEnv,
    _: JClass,
    authentication: JByteArray,
    state: JString,
    response: JString,
) -> jstring {
    let result = (|| {
        let authentication = Zeroizing::new(
            env.convert_byte_array(authentication)
                .map_err(|_| super::Rejected)?,
        );
        let state = Zeroizing::new(String::from(
            env.get_string(&state).map_err(|_| super::Rejected)?,
        ));
        let response = String::from(env.get_string(&response).map_err(|_| super::Rejected)?);
        super::finish(&authentication, state.as_bytes(), response.as_bytes())
    })();
    reply(env, result)
}
