import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("../", import.meta.url));

test("downscale config callbacks do not overwrite or duplicate the current frame", (t) => {
  const targetDir = mkdtempSync(join(tmpdir(), "capscr-downscale-"));
  t.after(() => rmSync(targetDir, { recursive: true, force: true }));
  const target = "wasm32-unknown-unknown";
  execFileSync("cargo", [
    "build", "--release", "-p", "capscr-downscale", "--target", target,
    "--target-dir", targetDir,
  ], { cwd: root, stdio: "pipe" });
  const wasm = readFileSync(join(targetDir, target, "release", "capscr_downscale.wasm"));

  let ex, config, configPtr, calls = 0;
  ex = new WebAssembly.Instance(new WebAssembly.Module(wasm), {
    capscr: {
      config_get(ptr, len) {
        assert.equal(Buffer.from(ex.memory.buffer, ptr, len).toString(), "max_dimension");
        calls++;
        if (config instanceof Error) throw config;
        if (config === null) return 0n;
        configPtr = ex.capscr_alloc(config.length);
        config.copy(Buffer.from(ex.memory.buffer, configPtr, config.length));
        return (BigInt(configPtr) << 32n) | BigInt(config.length);
      },
    },
  }).exports;

  function capture(input, expected) {
    configPtr = undefined;
    const ptr = ex.capscr_alloc(input.length);
    input.copy(Buffer.from(ex.memory.buffer, ptr, input.length));
    const before = ex.memory.buffer.byteLength;
    const packed = ex.capscr_on_capture(ptr, input.length);
    if (configPtr !== undefined) assert.notEqual(configPtr, ptr, "isolate host config writes");
    assert.deepEqual(Buffer.from(ex.memory.buffer, ptr, input.length), input);
    if (expected === null) {
      assert.equal(packed, 0n);
    } else {
      assert.notEqual(packed, 0n);
      const outPtr = Number(packed >> 32n), outLen = Number(packed & 0xffff_ffffn);
      assert.deepEqual(Buffer.from(ex.memory.buffer, outPtr, outLen), expected);
    }
    return ex.memory.buffer.byteLength - before;
  }

  const small = Buffer.alloc(12 + 3 * 3 * 4);
  small.writeUInt32LE(3, 0);
  small.writeUInt32LE(3, 4);
  small.writeUInt32LE(0xfedcba98, 8);
  for (let i = 0; i < 9; i++) small.set([i * 11, i * 13, i * 17, 255 - i * 5], 12 + i * 4);
  const reduced = Buffer.from([2,0,0,0,2,0,0,0,
    22,26,34,245, 38,45,59,237, 71,84,110,222, 88,104,136,215]);

  config = Buffer.from(" 2 ");
  capture(small, reduced);
  // Even factor-2 geometry uses a row-pair fast path. Include all channels
  // with non-integer averages to protect byte-for-byte truncation.
  const even = Buffer.alloc(12 + 4 * 4 * 4);
  even.writeUInt32LE(4, 0);
  even.writeUInt32LE(4, 4);
  for (let i = 0; i < 16; i++) {
    even.set([i * 13, i * 7, (i * 19) & 255, 255 - i * 17], 12 + i * 4);
  }
  capture(even, Buffer.from([2,0,0,0,2,0,0,0,
    32,17,47,212, 58,31,85,178, 136,73,199,76, 162,87,109,42]));
  for (const bad of [null, Buffer.from("0"), Buffer.from("not a number"), Buffer.of(0xff)]) {
    config = bad;
    capture(small, null); // default should leave this small capture alone
  }
  config = Buffer.from(" ".repeat(512 * 1024) + "2");
  capture(small, reduced); // config can grow and relocate its own slot

  config = new Error("host callback failed");
  assert.throws(() => capture(small, null), /host callback failed/);
  config = Buffer.from("2");
  capture(small, reduced); // the host may retain the instance after an import trap
  capture(small, reduced);

  const malformed = Buffer.from(small.subarray(0, 15));
  const before = calls;
  capture(malformed, null);
  assert.equal(calls, before, "invalid dimensions/length must not invoke the host callback");

  const fullhd = Buffer.alloc(12 + 1920 * 1080 * 4);
  fullhd.writeUInt32LE(1920, 0);
  fullhd.writeUInt32LE(1080, 4);
  config = Buffer.from("1920");
  assert.ok(capture(fullhd, null) < fullhd.length / 2, "no second frame in WASM memory");
});
