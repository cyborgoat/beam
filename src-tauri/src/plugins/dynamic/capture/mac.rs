use super::*;
use std::ffi::{c_void, CString};
unsafe extern "C" {
    fn beam_displays(out: *mut u32, limit: i32) -> i32;
    fn beam_place(win: *mut c_void, display: u32, mode: i32) -> bool;
    fn beam_start(id: u32, exclude: u32, w: u32, h: u32, fps: i32, cursor: bool) -> *mut c_void;
    fn beam_pixels(handle: *mut c_void, dst: *mut u8, x: u32, y: u32, w: u32, h: u32) -> i32;
    fn beam_finish(handle: *mut c_void);
    fn beam_window(win: *mut c_void) -> u32;
    fn beam_copy(src: *const u8, len: usize, path: *const std::ffi::c_char) -> i64;
    fn beam_sequence() -> i64;
}
// AppKit entry points are invoked by synchronous Tauri commands on the UI thread.
pub fn displays() -> Vec<Display> {
    let mut list = [[0u32; 4]; 32];
    let n = unsafe { beam_displays(list.as_mut_ptr().cast(), 32) };
    list[..n as usize]
        .iter()
        .map(|&[id, w, h, active]| Display {
            id,
            w,
            h,
            active: active != 0,
            x: 0,
            y: 0,
        })
        .collect()
}
pub fn place(win: &WebviewWindow, d: &Display, mode: i32) -> Result<u32, String> {
    let ptr = win.ns_window().map_err(error_message)?;
    unsafe {
        if !beam_place(ptr, d.id, mode) {
            return Err("Display disconnected.".into());
        }
        Ok(beam_window(ptr))
    }
}
pub struct Source(*mut c_void);
impl Source {
    pub fn new(d: &Display, exclude: u32, fps: u32, cursor: bool) -> Result<Self, String> {
        let ptr = unsafe { beam_start(d.id, exclude, d.w, d.h, fps as i32, cursor) };
        if ptr.is_null() {
            return Err("Capture unavailable. On macOS 12.3 or later, allow Beam in System Settings → Privacy & Security → Screen Recording, then reopen Beam.".into());
        }
        Ok(Self(ptr))
    }
    pub fn frame(&mut self, r: &Region, dst: &mut [u8]) -> Result<bool, String> {
        assert_eq!(dst.len(), (r.w * r.h * 4) as usize);
        match unsafe { beam_pixels(self.0, dst.as_mut_ptr(), r.x, r.y, r.w, r.h) } {
            1 => Ok(true),
            0 => Ok(false),
            _ => Err("Screen recording interrupted.".into()),
        }
    }
}
impl Drop for Source {
    fn drop(&mut self) {
        unsafe { beam_finish(self.0) }
    }
}
pub fn copy(_win: &WebviewWindow, bytes: &[u8], path: Option<&Path>) -> Result<i64, String> {
    let path = path.map(|p| CString::new(p.as_os_str().as_encoded_bytes()).unwrap());
    let token = unsafe {
        beam_copy(
            bytes.as_ptr(),
            bytes.len(),
            path.as_ref().map_or(std::ptr::null(), |s| s.as_ptr()),
        )
    };
    if token < 0 {
        Err("Could not copy image.".into())
    } else {
        Ok(token)
    }
}
pub fn sequence() -> i64 {
    unsafe { beam_sequence() }
}
