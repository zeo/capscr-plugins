# Grayscale

Turns every capture grayscale (BT.601 luma) before it is saved, copied or uploaded.

- Hook: `on_capture`
- Capability: `image = ["read", "modify"]`
- Requires capscr 0.5.0 or later

The code has no dependencies and works one pixel at a time, so it is easy to turn into another filter such as invert, sepia or threshold.
