# sounds

Plays a WAV file of your choice before a capture, after it, after a save and after an upload.

**It does not run in current capscr.** The plugin installs and is listed, but plays nothing: capscr runs plugins as sandboxed WASM, and the sandbox has no audio output. `src/lib.rs` is the original native code, kept for reference. capscr has its own built-in capture and upload sounds, which work without this plugin.

## What the code does

It listens for `PreCapture`, `PostCapture`, `PostSave` and `PostUpload`, and plays the file set for each. Playback uses `rodio` on its own thread, so a long sound does not hold up the capture.

## Config used by the native code

```toml
[sounds]
enabled = true
volume = 1.0           # 0.0 to 1.0

[sounds.sounds.pre_capture]
path = "..."           # absolute or relative to plugin dir

[sounds.sounds.post_capture]
path = "..."
volume = 0.8           # per-event override
only_modes = ["region", "window"]   # optional filter

[sounds.sounds.post_save]
path = "..."

[sounds.sounds.post_upload]
path = "..."
```

## License

MIT. See `LICENSE` at the repo root.
