use std::{panic::catch_unwind, slice};

const FAILED: i32 = -1;

fn reply<T: AsRef<str>>(output: *mut u8, length: usize, result: Result<T, super::Rejected>) -> i32 {
    let Ok(value) = result else { return FAILED };
    let bytes = value.as_ref().as_bytes();
    if bytes.len() > length {
        return FAILED;
    }
    // The caller reserves this buffer until the call returns.
    let target = unsafe { slice::from_raw_parts_mut(output, bytes.len()) };
    target.copy_from_slice(bytes);
    bytes.len() as i32
}

/// All pointers must address their declared buffer lengths for the duration of the call.
/// The output buffer must be writable and disjoint from all input buffers.
#[no_mangle]
pub unsafe extern "C" fn life_pake_start(
    authentication: *const u8,
    output: *mut u8,
    capacity: usize,
) -> i32 {
    if authentication.is_null() || output.is_null() || capacity > 1024 {
        return FAILED;
    }
    catch_unwind(|| {
        let authentication = unsafe { slice::from_raw_parts(authentication, 32) };
        reply(output, capacity, super::start(authentication))
    })
    .unwrap_or(FAILED)
}

/// The buffers follow the same lifetime and disjoint-output contract as life_pake_start.
#[no_mangle]
pub unsafe extern "C" fn life_pake_finish_production(
    authentication: *const u8,
    state: *const u8,
    state_size: usize,
    response: *const u8,
    response_size: usize,
    output: *mut u8,
    capacity: usize,
) -> i32 {
    finish(
        authentication,
        state,
        state_size,
        response,
        response_size,
        output,
        capacity,
        super::finish_production,
    )
}

/// The buffers follow the same lifetime and disjoint-output contract as life_pake_start.
#[no_mangle]
pub unsafe extern "C" fn life_pake_finish(
    authentication: *const u8,
    state: *const u8,
    state_size: usize,
    response: *const u8,
    response_size: usize,
    output: *mut u8,
    capacity: usize,
) -> i32 {
    finish(
        authentication,
        state,
        state_size,
        response,
        response_size,
        output,
        capacity,
        super::finish,
    )
}

#[allow(clippy::too_many_arguments)]
unsafe fn finish(
    authentication: *const u8,
    state: *const u8,
    state_size: usize,
    response: *const u8,
    response_size: usize,
    output: *mut u8,
    capacity: usize,
    exchange: fn(&[u8], &[u8], &[u8]) -> Result<String, super::Rejected>,
) -> i32 {
    if authentication.is_null()
        || state.is_null()
        || response.is_null()
        || output.is_null()
        || state_size > 512
        || response_size > 512
        || capacity > 1024
    {
        return FAILED;
    }
    catch_unwind(|| {
        let authentication = unsafe { slice::from_raw_parts(authentication, 32) };
        let state = unsafe { slice::from_raw_parts(state, state_size) };
        let response = unsafe { slice::from_raw_parts(response, response_size) };
        reply(output, capacity, exchange(authentication, state, response))
    })
    .unwrap_or(FAILED)
}
