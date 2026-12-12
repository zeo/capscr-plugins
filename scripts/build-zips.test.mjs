import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "capscr-zips-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "scripts"));
  cpSync(
    new URL("build-zips.mjs", import.meta.url),
    join(root, "scripts/build-zips.mjs"),
  );
  mkdirSync(join(root, "dist"));
  writeFileSync(join(root, "dist/previous.zip"), "previous release");
  // Use one metadata-only plugin and one dependency-free WASM crate.
  for (const file of [
    "sounds/plugin.toml",
    "grayscale/plugin.toml",
    "grayscale/Cargo.toml",
    "grayscale/src/lib.rs",
  ]) {
    cpSync(new URL(`../${file}`, import.meta.url), join(root, file));
  }
  writeFileSync(
    join(root, "Cargo.toml"),
    '[workspace]\nresolver = "2"\nmembers = ["grayscale"]\n',
  );
  const plugins = ["sounds", "grayscale"].map((id) => ({ id, version: "0.1.0" }));
  writeFileSync(join(root, "registry.json"), JSON.stringify({ plugins }));
  return root;
}

function build(root) {
  return spawnSync(process.execPath, ["scripts/build-zips.mjs"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, CARGO_TARGET_DIR: join(root, "custom target") },
  });
}

function expectFailure(root, reason) {
  const registry = readFileSync(join(root, "registry.json"));
  const result = build(root);
  assert.notEqual(result.status, 0, result.stdout);
  assert.match(result.stderr, reason);
  assert.deepEqual(readdirSync(join(root, "dist")), ["previous.zip"]);
  assert.equal(
    readFileSync(join(root, "dist/previous.zip"), "utf8"),
    "previous release",
  );
  assert.deepEqual(readFileSync(join(root, "registry.json")), registry);
}

test("a missing manifest fails without replacing the release", (t) => {
  const root = fixture(t);
  rmSync(join(root, "grayscale/plugin.toml"));
  expectFailure(root, /grayscale.*plugin\.toml/);
});

test("a successful build without a WASM artifact fails before replacing any ZIP", (t) => {
  const root = fixture(t);
  const manifest = join(root, "grayscale/Cargo.toml");
  writeFileSync(
    manifest,
    readFileSync(manifest, "utf8").replace('"cdylib"', '"rlib"'),
  );
  expectFailure(root, /grayscale.*wasm/i);
});

test("package the current Cargo output, not stale files in target/", (t) => {
  const root = fixture(t);
  const first = build(root);
  assert.equal(first.status, 0, first.stderr);
  const path = join(root, "dist/grayscale-0.1.0.zip");
  const zip = readFileSync(path);
  assert.ok(zip.includes("plugin.wasm"));
  const stale = join(root, "target/wasm32-unknown-unknown/release");
  mkdirSync(stale, { recursive: true });
  writeFileSync(join(stale, "capscr_grayscale.wasm"), "stale");
  const second = build(root);
  assert.equal(second.status, 0, second.stderr);
  assert.deepEqual(readFileSync(path), zip);
  const { plugins } = JSON.parse(
    readFileSync(join(root, "registry.json"), "utf8"),
  );
  for (const entry of plugins) {
    const bytes = readFileSync(
      join(root, "dist", `${entry.id}-${entry.version}.zip`),
    );
    assert.equal(entry.size_bytes, bytes.length);
    assert.equal(entry.sha256, createHash("sha256").update(bytes).digest("hex"));
  }
});
