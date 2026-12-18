import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("../", import.meta.url));

test("borders writes only opaque 8px edges and preserves interior pixels", (t) => {
  const targetDir = mkdtempSync(join(tmpdir(), "capscr-borders-"));
  t.after(() => rmSync(targetDir, { recursive: true, force: true }));
  const target = "wasm32-unknown-unknown";
  execFileSync("cargo", [
    "build", "--release", "-p", "capscr-borders", "--target", target,
    "--target-dir", targetDir,
  ], { cwd: root, stdio: "pipe" });
  const wasm = readFileSync(join(targetDir, target, "release", "capscr_borders.wasm"));
  const { exports: { memory, capscr_alloc, capscr_on_capture } } =
    new WebAssembly.Instance(new WebAssembly.Module(wasm));

  function capture(input, len = input.length) {
    const ptr = capscr_alloc(input.length);
    input.copy(Buffer.from(memory.buffer, ptr, input.length));
    const packed = capscr_on_capture(ptr, len);
    assert.deepEqual(Buffer.from(memory.buffer, ptr, input.length), input);
    if (packed === 0n) return null;
    return Buffer.from(memory.buffer, Number(packed >> 32n), Number(packed & 0xffff_ffffn));
  }

  for (const [w, h] of [[1, 1], [3, 5], [16, 11], [17, 15], [253, 97], [16368, 1], [1, 16368], [2, 1]]) {
    const input = Buffer.alloc(12 + w * h * 4);
    input.writeUInt32LE(w, 0);
    input.writeUInt32LE(h, 4);
    input.writeUInt32LE(0xfedcba98, 8);
    for (let i = 12; i < input.length; i++) input[i] = (i * 131) & 255;

    const expected = Buffer.alloc(8 + (w + 16) * (h + 16) * 4, Buffer.from([40, 40, 40, 255]));
    expected.writeUInt32LE(w + 16, 0);
    expected.writeUInt32LE(h + 16, 4);
    for (let y = 0; y < h; y++) {
      const start = 12 + y * w * 4;
      input.copy(expected, 8 + ((y + 8) * (w + 16) + 8) * 4, start, start + w * 4);
    }
    assert.deepEqual(capture(input), expected);
  }

  for (const [w, h, pixelBytes, len] of [
    [0, 0, 0, 12], [1, 1, 4, 11], [1, 1, 3, 15], [1, 1, 8, 20],
    [16369, 1, 16369 * 4, 16369 * 4 + 12], [1, 16369, 16369 * 4, 16369 * 4 + 12],
  ]) {
    const input = Buffer.alloc(12 + pixelBytes, 0xaa);
    input.writeUInt32LE(w, 0);
    input.writeUInt32LE(h, 4);
    assert.equal(capture(input, len), null);
  }
  assert.equal(capscr_on_capture(-1, 16), 0n);
});
