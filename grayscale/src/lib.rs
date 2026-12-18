#![cfg(target_arch = "wasm32")] // wasm-only plugin; empty lib on other targets
//! capscr plugin: convert each capture to grayscale (BT.601 luma).
//!
//! A minimal showcase of the v0.5 image-blob `on_capture` API — it rewrites the
//! captured pixels and returns a replacement image. Pure byte math, no deps.
//! See docs/plugin-runtime.md for the on_capture wire format.

// host writes the input blob ([w][h][mode][rgba]) here via capscr_alloc
static mut SCRATCH: Vec<u8> = Vec::new();

#[no_mangle]
pub extern "C" fn capscr_alloc(size: i32) -> i32 {
    let size = size.max(0) as usize;
    // SAFETY: single-threaded wasm; calls are serialised by the host store lock
    unsafe {
        let buf = &mut *core::ptr::addr_of_mut!(SCRATCH);
        buf.clear();
        buf.reserve(size);
        buf.as_mut_ptr() as i32
    }
}

/// on_capture: 0 = continue unchanged, >0 = packed (ptr<<32)|len of a
/// replacement [w:u32][h:u32][rgba] blob. (We never cancel.)
#[no_mangle]
pub extern "C" fn capscr_on_capture(ptr: i32, len: i32) -> i64 {
    if ptr < 0 || len < 12 {
        return 0;
    }
    // SAFETY: the host initialized this allocation and does not touch it while
    // the hook runs. It copies a replacement before the next call reuses it.
    let input = unsafe { core::slice::from_raw_parts_mut(ptr as *mut u8, len as usize) };
    let w = u32::from_le_bytes([input[0], input[1], input[2], input[3]]);
    let h = u32::from_le_bytes([input[4], input[5], input[6], input[7]]);
    let expected = (w as usize).saturating_mul(h as usize).saturating_mul(4);
    if input.len() - 12 != expected || expected == 0 {
        return 0;
    }

    // Drop the mode word by writing each converted pixel into the preceding
    // slot. The [w][h] header stays put, and no unread pixel is overwritten.
    let mut pixels = input[8..].chunks_exact_mut(4);
    let Some(mut out) = pixels.next() else {
        return 0;
    };
    for px in pixels {
        let y = (px[0] as u32 * 299 + px[1] as u32 * 587 + px[2] as u32 * 114) / 1000;
        out.copy_from_slice(&[y as u8, y as u8, y as u8, px[3]]);
        out = px;
    }
    ((ptr as i64) << 32) | (len as i64 - 4)
}
