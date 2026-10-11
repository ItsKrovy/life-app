#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(windows)]
    life_desktop::native::run();
    #[cfg(not(windows))]
    eprintln!("Life desktop currently targets Windows. Core tests can run on any platform.");
}
