import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("../", import.meta.url));

test("grayscale compacts capture pixels in its original WASM allocation", (t) => {
  const targetDir = mkdtempSync(join(tmpdir(), "capscr-grayscale-"));
  t.after(() => rmSync(targetDir, { recursive: true, force: true }));
  const target = "wasm32-unknown-unknown";
  execFileSync("cargo", [
    "build", "--release", "-p", "capscr-grayscale", "--target", target,
    "--target-dir", targetDir,
  ], { cwd: root, stdio: "pipe" });
  const wasm = readFileSync(join(targetDir, target, "release", "capscr_grayscale.wasm"));
  const { exports: { memory, capscr_alloc, capscr_on_capture } } =
    new WebAssembly.Instance(new WebAssembly.Module(wasm));

  function capture(input, len = input.length) {
    const ptr = capscr_alloc(input.length + 4);
    const bytes = Buffer.from(memory.buffer, ptr, input.length + 4);
    input.copy(bytes);
    bytes.fill(0x5a, input.length);
    return { ptr, packed: capscr_on_capture(ptr, len) };
  }

  for (const [w, h] of [[1, 1], [1, 19], [19, 1], [3, 5], [257, 101], [2, 1]]) {
    const input = Buffer.alloc(12 + w * h * 4);
    input.writeUInt32LE(w, 0);
    input.writeUInt32LE(h, 4);
    input.writeUInt32LE(0xfedcba98, 8);
    const expected = Buffer.alloc(input.length - 4);
    input.copy(expected, 0, 0, 8);
    for (let i = 0; i < w * h; i++) {
      const r = (i * 13 + 190) & 255;
      const g = (i * 99 + 42) & 255;
      const b = (i * 7 + 37) & 255;
      const a = i & 255;
      input.set([r, g, b, a], 12 + i * 4);
      const y = Math.floor((r * 299 + g * 587 + b * 114) / 1000);
      expected.set([y, y, y, a], 8 + i * 4);
    }

    const { ptr, packed } = capture(input);
    assert.equal(Number(packed >> 32n), ptr, "reuse the capture allocation");
    assert.equal(Number(packed & 0xffff_ffffn), expected.length);
    assert.deepEqual(Buffer.from(memory.buffer, ptr, expected.length), expected);
    assert.deepEqual(Buffer.from(memory.buffer, ptr + input.length, 4), Buffer.alloc(4, 0x5a));
  }

  for (const [w, h, pixelBytes, len] of [
    [0, 0, 0, 12], [0, 1, 4, 16], [1, 1, 4, 11], [1, 1, 3, 15],
    [1, 1, 8, 20], [0xffff_ffff, 0xffff_ffff, 4, 16], [1, 1, 4, -1],
  ]) {
    const input = Buffer.alloc(12 + pixelBytes, 0xcc);
    input.writeUInt32LE(w, 0);
    input.writeUInt32LE(h, 4);
    const { ptr, packed } = capture(input, len);
    assert.equal(packed, 0n);
    assert.deepEqual(Buffer.from(memory.buffer, ptr, input.length), input);
  }
  assert.equal(capscr_on_capture(-1, 16), 0n);
});
