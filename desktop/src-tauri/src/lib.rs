pub mod alerts;
pub mod fasting;
pub mod model;
pub mod releases;
pub mod remote;
pub mod schedule;

#[cfg(windows)]
pub mod native;

#[cfg(any(windows, test))]
mod vault;

#[cfg(any(windows, test))]
mod device;

#[cfg(any(windows, test))]
mod shadow;
