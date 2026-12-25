# Webhook Notify

Posts the link to a webhook whenever an upload succeeds. The request body is `{"content": "<url>"}`, sent as `application/json`.

- Hook: `on_upload_success`
- Capability: `fetch = ["https://discord.com/api/webhooks/*"]`
- Requires capscr 0.5.0 or later

## Setup

After installing, create `config.toml` in the plugin's folder:

- Windows: `%APPDATA%\capscr\capscr\data\plugins\webhook-notify\config.toml`
- Linux: `~/.local/share/capscr/plugins/webhook-notify/config.toml`

```toml
webhook_url = "https://discord.com/api/webhooks/123456/your-token"
```

Discord webhooks need nothing else. To post to another host, change the `fetch` pattern in `plugin.toml` to cover its URL and rebuild the plugin. The service also has to accept a JSON body with a `content` field.

## Limits

capscr only sends the request if the URL matches the `fetch` pattern. It requires https, rejects unusual ports and private or loopback addresses, does not follow redirects, and caps the request and the response at 1 MiB each.
