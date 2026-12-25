# hotbar

A floating toolbar of capture buttons, pinned to one edge of the screen.

**It does not run in current capscr.** The plugin installs and is listed, but no toolbar appears: capscr runs plugins as sandboxed WASM, and the sandbox has no way to open a window. `src/lib.rs` is the original native Windows code, kept for reference.

## What the code does

It opens a borderless always-on-top window with acrylic blur (`DwmEnableBlurBehindWindow` and `SetWindowCompositionAttribute`). Each button sends a key sequence through `SendInput`, which capscr's hotkey thread sees as an ordinary key press. The bar can hide itself after a delay.

The blur uses Win32 calls, so the code is Windows only.

## Config used by the native code

```toml
[hotbar]
enabled = true
position = "top"             # top | bottom | left | right
auto_hide = true
auto_hide_delay_ms = 1500

[hotbar.size]
button_size = 36
spacing = 4

[hotbar.theme]
foreground = [240, 240, 240, 255]
background = [30, 30, 30, 220]

[hotbar.glass]
enabled = true
blur_amount = 30
tint_color = [30, 30, 30, 180]

[[hotbar.buttons]]
label = "region"
glyph = "▢"
keys = ["Numpad5"]

[[hotbar.buttons]]
label = "gif"
glyph = "▶"
keys = ["Pause"]
```

## License

MIT. See `LICENSE` at the repo root.
