#![cfg(target_arch = "wasm32")] // wasm-only plugin; empty lib on other targets
//! capscr plugin: downscale captures whose longest side exceeds a configured
//! limit, so saved/uploaded images stay small. The limit is read at runtime from
//! `config.toml` (`max_dimension`, default 1920). Box-average downscale by an
//! integer factor — dependency-free. Demonstrates `config_get` + the v0.5
//! image-blob `on_capture` API together. See docs/plugin-runtime.md for the ABI.

const DEFAULT_MAX_DIM: u32 = 1920;
const CONFIG_KEY: &str = "max_dimension";

// The host uses capscr_alloc both for capture bytes and when returning a
// config value to the same instance. Route the latter to the other slot so
// the capture survives the callback without a full-frame copy.
static mut CAPTURE: Vec<u8> = Vec::new();
static mut CONFIG: Vec<u8> = Vec::new();
static mut PROTECTED_CAPTURE: Option<i32> = None;
static mut OUTPUT: Vec<u8> = Vec::new();

#[no_mangle]
pub extern "C" fn capscr_alloc(size: i32) -> i32 {
    let size = size.max(0) as usize;
    // SAFETY: single-threaded wasm; calls are serialised by the host store lock
    unsafe {
        let capture = core::ptr::addr_of_mut!(CAPTURE);
        let config = core::ptr::addr_of_mut!(CONFIG);
        // Select by address rather than by a boolean: if the import trapped
        // last time, the next capture can already be in the config slot.
        let slot = if PROTECTED_CAPTURE == Some((*capture).as_ptr() as i32) {
            config
        } else {
            capture
        };
        let buf = &mut *slot;
        buf.clear();
        buf.reserve(size);
        buf.as_mut_ptr() as i32
    }
}

#[link(wasm_import_module = "capscr")]
extern "C" {
    fn config_get(key_ptr: i32, key_len: i32) -> i64;
}

/// Read max_dimension on each capture, falling back to the default.
fn read_max_dim(capture_ptr: i32) -> u32 {
    // SAFETY: calls run on one wasm thread. Do not retain a borrow of either
    // slot across the import, which may call back into capscr_alloc.
    let packed = unsafe {
        PROTECTED_CAPTURE = Some(capture_ptr);
        let packed = config_get(CONFIG_KEY.as_ptr() as i32, CONFIG_KEY.len() as i32);
        PROTECTED_CAPTURE = None;
        packed
    };
    if packed == 0 {
        return DEFAULT_MAX_DIM;
    }
    let ptr = ((packed as u64) >> 32) as usize;
    let len = (packed as u64 & 0xffff_ffff) as usize;
    let s = unsafe { core::slice::from_raw_parts(ptr as *const u8, len) };
    core::str::from_utf8(s)
        .ok()
        .and_then(|t| t.trim().parse::<u32>().ok())
        .filter(|&d| d > 0)
        .unwrap_or(DEFAULT_MAX_DIM)
}

/// on_capture: 0 = continue unchanged, >0 = packed (ptr<<32)|len of a
/// replacement [w:u32][h:u32][rgba] blob. (never cancels)
#[no_mangle]
pub extern "C" fn capscr_on_capture(ptr: i32, len: i32) -> i64 {
    // A previous host trap can leave an address pinned. Clear it even if the
    // next capture is malformed; read_max_dim pins this frame anew if needed.
    unsafe { PROTECTED_CAPTURE = None };
    if ptr < 0 || len < 12 {
        return 0;
    }
    // SAFETY: the host initialized this eight-byte header and the full input.
    let (w, h) = {
        let header = unsafe { core::slice::from_raw_parts(ptr as *const u8, 8) };
        let w = u32::from_le_bytes([header[0], header[1], header[2], header[3]]);
        let h = u32::from_le_bytes([header[4], header[5], header[6], header[7]]);
        (w, h)
    };
    let expected = (w as usize).saturating_mul(h as usize).saturating_mul(4);
    if (len as usize) - 12 != expected || expected == 0 {
        return 0;
    }

    let max_dim = read_max_dim(ptr);
    let longest = w.max(h);
    if longest <= max_dim {
        return 0; // already within the limit — leave it untouched
    }

    // The configuration import has returned; it used the other slot.
    let rgba = unsafe { core::slice::from_raw_parts((ptr as *const u8).add(12), expected) };

    // integer box-average downscale: factor = ceil(longest / max_dim)
    let f = longest.div_ceil(max_dim).max(2);
    let nw = w.div_ceil(f);
    let nh = h.div_ceil(f);
    let row = w as usize * 4;
    let out_len = 8 + (nw as usize) * (nh as usize) * 4;

    if f == 2 && (w | h) & 1 == 0 {
        return even_half_scale(rgba, row, nw, nh, out_len);
    }

    // SAFETY: serialised calls; the host copies the bytes out before the next
    // call clears this buffer
    unsafe {
        let out = &mut *core::ptr::addr_of_mut!(OUTPUT);
        out.clear();
        out.reserve(out_len);
        out.extend_from_slice(&nw.to_le_bytes());
        out.extend_from_slice(&nh.to_le_bytes());
        for oy in 0..nh {
            for ox in 0..nw {
                // average the f×f input block (clamped at the edges)
                let (mut r, mut g, mut b, mut a, mut n) = (0u32, 0u32, 0u32, 0u32, 0u32);
                let x0 = ox * f;
                let y0 = oy * f;
                for dy in 0..f {
                    let y = y0 + dy;
                    if y >= h {
                        break;
                    }
                    for dx in 0..f {
                        let x = x0 + dx;
                        if x >= w {
                            break;
                        }
                        let i = y as usize * row + x as usize * 4;
                        r += rgba[i] as u32;
                        g += rgba[i + 1] as u32;
                        b += rgba[i + 2] as u32;
                        a += rgba[i + 3] as u32;
                        n += 1;
                    }
                }
                let n = n.max(1);
                out.push((r / n) as u8);
                out.push((g / n) as u8);
                out.push((b / n) as u8);
                out.push((a / n) as u8);
            }
        }
        let p = out.as_ptr() as i64;
        (p << 32) | (out_len as i64 & 0xffff_ffff)
    }
}

// In the common even 2× case every box has exactly four pixels, so the
// whole job can walk rows without per-pixel edge tests or divisions.
#[inline(never)]
fn even_half_scale(rgba: &[u8], row: usize, nw: u32, nh: u32, out_len: usize) -> i64 {
    // SAFETY: no concurrent hook, and the host copies the result before reuse.
    let out = unsafe { &mut *core::ptr::addr_of_mut!(OUTPUT) };
    out.clear();
    out.resize(out_len, 0);
    out[..4].copy_from_slice(&nw.to_le_bytes());
    out[4..8].copy_from_slice(&nh.to_le_bytes());
    for (pair, output_row) in rgba
        .chunks_exact(row * 2)
        .zip(out[8..].chunks_exact_mut(row / 2))
    {
        let (top, bottom) = pair.split_at(row);
        for ((top, bottom), out) in top
            .chunks_exact(8)
            .zip(bottom.chunks_exact(8))
            .zip(output_row.chunks_exact_mut(4))
        {
            for c in 0..4 {
                let sum = top[c] as u16 + top[c + 4] as u16
                    + bottom[c] as u16 + bottom[c + 4] as u16;
                out[c] = (sum >> 2) as u8;
            }
        }
    }
    ((out.as_ptr() as i64) << 32) | (out_len as i64 & 0xffff_ffff)
}
