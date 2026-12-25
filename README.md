# capscr-plugins

Source, zips and registry for the plugins in [capscr](https://github.com/zeo/capscr)'s Marketplace tab.

capscr reads its plugin list from `https://rot.lt/capscr/registry.json`, which mirrors the `registry.json` in this repo. The zips it links to are built here and served from `https://rot.lt/capscr/plugins/<id>-<version>.zip`.

## Plugins

| id | what it does | hooks | capability | min capscr |
|----|------|---------|-----------|-----------|
| `copy-file-path` | copies the saved path to the clipboard | on_capture_saved | clipboard:write | 0.4.0 |
| `capture-logger` | logs saves and uploads | on_capture_saved, on_upload_success | none | 0.4.0 |
| `desktop-toast` | shows a notification with the URL after an upload | on_upload_success | notifications:show | 0.4.0 |
| `grayscale` | turns every capture grayscale | on_capture | image:read,modify | 0.5.0 |
| `borders` | draws a solid border around captures | on_capture | image:read,modify | 0.5.0 |
| `webhook-notify` | posts the uploaded link to a webhook | on_upload_success | fetch | 0.5.0 |
| `downscale` | shrinks captures past a maximum size | on_capture | image:read,modify | 0.5.0 |
| `sounds` | event sounds | none yet | needs audio output | does not run |
| `hotbar` | floating toolbar | none yet | needs a window | does not run |

`sounds` and `hotbar` install and appear in the list, but do nothing. They were written against an older native plugin interface, and the WASM sandbox gives plugins no audio output and no way to open a window.

## Writing a plugin

A plugin is a Rust `cdylib` compiled to `wasm32-unknown-unknown`. capscr loads `plugin.wasm` and calls the hooks it exports.

- Export `memory` and `capscr_alloc(size: i32) -> i32`. capscr writes hook payloads into the memory you return.
- Export one or more hooks: `capscr_on_capture_saved(ptr,len)`, `capscr_on_upload_success(ptr,len)`, or `capscr_on_capture(ptr,len) -> i64` (capscr 0.5 and later).
- Import host functions from the `capscr` module, such as `log`, `clipboard_write_text`, `notify` and `fetch`.
- Declare the matching `[capabilities]` in `plugin.toml`. capscr refuses calls you did not declare.

`plugin.toml` has `[plugin]`, `[runtime]`, `[hooks]` and `[capabilities]` sections. The wire format and a full Rust example are in capscr's [`docs/plugin-runtime.md`](https://github.com/zeo/capscr/blob/master/docs/plugin-runtime.md).

None of the working plugins here has dependencies, so any of them can be copied as a starting point. `copy-file-path` is the simplest event plugin and `grayscale` the simplest image filter. Each is wrapped in `#![cfg(target_arch = "wasm32")]` so that a normal `cargo build` of the workspace still succeeds.

## Layout

```
capscr-plugins/
├── registry.json          plugin list, mirrored by rot.lt
├── <id>/
│   ├── plugin.toml        manifest (in the zip)
│   ├── README.md          (in the zip)
│   ├── Cargo.toml         (not in the zip)
│   └── src/lib.rs         (not in the zip)
├── scripts/build-zips.mjs builds the wasm, packs dist/, updates registry.json
├── dist/                  built zips, tracked in git
├── Cargo.toml             workspace
└── LICENSE
```

## Building

```bash
# once
rustup target add wasm32-unknown-unknown

# test the packaging in temporary directories, leaving dist/ and registry.json alone
node --test scripts/build-zips.test.mjs

# build every plugin, pack the zips, update sha256 and size_bytes in registry.json
node scripts/build-zips.mjs
```

The script takes the WASM paths from Cargo's own output, so `CARGO_TARGET_DIR` works. If a manifest or WASM file is missing it stops before replacing any zip or touching the registry. For a new plugin, leave `sha256` and `size_bytes` empty in `registry.json` and the script fills them in.

## Publishing

Commit `registry.json` and `dist/*.zip`, then push. That alone does not publish anything, because rot.lt is a separate repo with its own copies. There, the new zips go in `static/capscr/plugins/`, and the id, version, URL, hash and size of each go in `src/lib/data/plugins.ts`, which generates the public `registry.json`. The site then needs a deploy.

## License

MIT. See [`LICENSE`](LICENSE).
