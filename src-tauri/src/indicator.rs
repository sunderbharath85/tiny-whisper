//! The floating indicator window: an island at the top centre of the screen,
//! like the iPhone's Dynamic Island.
//!
//! The window is larger than the island so the island can grow (errors wrap
//! onto more lines); the rest is transparent. It never takes the mouse, so
//! that transparent strip doesn't block the tabs and title bars under it.

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Manager, PhysicalPosition, WebviewWindow};

const LABEL: &str = "indicator";

/// Gap between the top of the screen's work area and the window, in logical
/// pixels. The island itself sits a few pixels lower (see `Indicator.tsx`).
const TOP_GAP: f64 = 8.0;

/// Whether `show_indicator` put the indicator up. Kept here rather than asking
/// the window, because `is_visible()` waits on the main thread and
/// `emit_status` runs on worker threads.
static SHOWN: AtomicBool = AtomicBool::new(false);

/// One-time window setup. Runs in `setup`, on the main thread.
pub fn setup(app: &AppHandle) {
    let Some(w) = app.get_webview_window(LABEL) else { return };
    let _ = w.set_ignore_cursor_events(true);
    place(&w);
    #[cfg(target_os = "macos")]
    float_over_fullscreen_apps(&w);
}

pub fn show_indicator(app: &AppHandle) {
    SHOWN.store(true, Ordering::SeqCst);
    // Placing reads the monitors, which waits on the main thread; do it all
    // there so callers on worker threads don't block.
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(w) = handle.get_webview_window(LABEL) {
            place(&w);
            let _ = w.show();
            raise_to_top(&w);
        }
    });
}

pub fn hide_indicator(app: &AppHandle) {
    SHOWN.store(false, Ordering::SeqCst);
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.hide();
    }
}

/// Re-raise the indicator while it is up, so a window that took the top of
/// the z-order mid-dictation doesn't keep it covered.
pub fn raise_if_visible(app: &AppHandle) {
    if !SHOWN.load(Ordering::SeqCst) {
        return;
    }
    if let Some(w) = app.get_webview_window(LABEL) {
        raise_to_top(&w);
    }
}

/// Put the indicator back at the top of the always-on-top band.
///
/// `alwaysOnTop` alone isn't enough: showing a hidden window keeps its old
/// place in the z-order, so any always-on-top window activated since (the
/// taskbar, another overlay, a fullscreen player) stays above it. And
/// `set_always_on_top(true)` on a window that already has the flag does
/// nothing, because tao only calls `SetWindowPos` when the flag changes —
/// so clear it and set it again.
fn raise_to_top(w: &WebviewWindow) {
    let _ = w.set_always_on_top(false);
    let _ = w.set_always_on_top(true);
}

/// Centre the window at the top of the work area of the screen the mouse is
/// on (the primary screen if that can't be told). The work area starts below
/// the macOS menu bar and below a Windows taskbar docked at the top.
///
/// Done on every show, so it follows the user across screens and survives
/// resolution changes. Works in physical pixels, converting the window's size
/// to the target screen's scale, so mixed-DPI setups centre correctly.
fn place(w: &WebviewWindow) {
    let monitor = w
        .cursor_position()
        .ok()
        .and_then(|p| w.monitor_from_point(p.x, p.y).ok().flatten())
        .or_else(|| w.primary_monitor().ok().flatten());
    let Some(m) = monitor else { return };
    let (Ok(size), Ok(own_scale)) = (w.outer_size(), w.scale_factor()) else { return };

    let scale = m.scale_factor();
    let width = (size.width as f64 / own_scale * scale).round() as i32;
    let area = m.work_area();
    let x = area.position.x + (area.size.width as i32 - width) / 2;
    let y = area.position.y + (TOP_GAP * scale).round() as i32;
    let _ = w.set_position(PhysicalPosition::new(x, y));
}

/// Let the indicator show over another app's fullscreen window on macOS.
///
/// A fullscreen app gets a Space of its own, and an always-on-top window
/// doesn't follow it there by default. It has to be allowed on every Space
/// (`CanJoinAllSpaces`) and in fullscreen Spaces (`FullScreenAuxiliary`).
/// Tauri's `visibleOnAllWorkspaces` only sets the first, so set the
/// behaviour directly. `Stationary` keeps it put during Mission Control and
/// `IgnoresCycle` keeps it out of Cmd-`.
#[cfg(target_os = "macos")]
fn float_over_fullscreen_apps(w: &WebviewWindow) {
    use objc2_app_kit::{NSWindow, NSWindowCollectionBehavior};

    let Ok(ptr) = w.ns_window() else { return };
    // SAFETY: Tauri returns the window's live NSWindow, and `setup` runs on
    // the main thread, which is the only thread AppKit allows this on.
    let ns_window: &NSWindow = unsafe { &*ptr.cast::<NSWindow>() };
    ns_window.setCollectionBehavior(
        NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::FullScreenAuxiliary
            | NSWindowCollectionBehavior::Stationary
            | NSWindowCollectionBehavior::IgnoresCycle,
    );
}
