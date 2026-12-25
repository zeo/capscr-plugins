# Downscale

Shrinks a capture when its longest side is over a limit, before it is saved, copied or uploaded. Smaller captures are left alone.

- Hook: `on_capture`
- Capability: `image = ["read", "modify"]`
- Requires capscr 0.5.0 or later

## Config

The limit is 1920 px unless you set another in `config.toml`, inside the plugin's folder:

- Windows: `%APPDATA%\capscr\capscr\data\plugins\downscale\config.toml`
- Linux: `~/.local/share/capscr/plugins/downscale/config.toml`

```toml
max_dimension = 1920   # longest side, in px
```

The image is reduced by a whole-number factor using box averaging, so the result can come out smaller than the limit. With the limit at 1920, a 2560 px wide capture becomes 1280 px wide.
