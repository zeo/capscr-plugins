# Capture Logger

Writes a line to capscr's log whenever a capture is saved or an upload succeeds. It is a small starting point for a new plugin, and a quick way to check that plugins are receiving events.

- Hooks: `on_capture_saved`, `on_upload_success`
- Capability: none (`log` is always available)
- Requires capscr 0.4.0 or later
