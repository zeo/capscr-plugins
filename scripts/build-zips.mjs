#!/usr/bin/env node
// Build each plugin and pack it into a release zip, compute sha256, update
// registry.json. Run from repo root: `node scripts/build-zips.mjs`.
//
// WASM plugins (plugin.toml has `type = "wasm"`): this compiles the crate to
// wasm32-unknown-unknown and includes the resulting module as `plugin.wasm`.
//   Prereq: `rustup target add wasm32-unknown-unknown`.
// Metadata-only plugins (no wasm runtime — e.g. sounds, hotbar pending audio/UI
// host capabilities): packed with just their manifest + docs.
//
// Files in each zip: plugin.toml (required), plugin.wasm (wasm plugins),
// README.md (if present), assets/** (if present).
// Excluded: src/, Cargo.toml, Cargo.lock, target/.
//
// Pure-JS zip writer (zlib.deflateRawSync + manual ZIP container) so there's no
// tar/zip/7z dependency. APPNOTE.TXT §4 subset: STORE/DEFLATE, no zip64.

import { deflateRawSync } from "node:zlib";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const distDir = join(root, "dist");
const registryPath = join(root, "registry.json");
const WASM_TARGET = "wasm32-unknown-unknown";

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    t[n] = c >>> 0;
  }
  return t;
})();

const registry = JSON.parse(readFileSync(registryPath, "utf8"));

// Read every required manifest before building. Missing inputs must fail the
// release, not silently leave a registry entry pointing at a deleted zip.
const plugins = registry.plugins.map((entry) => {
  const { id } = entry;
  const dir = join(root, id);
  const manifest = readFileSync(join(dir, "plugin.toml"));
  // Avoid a TOML dependency for the runtime declaration in our manifests.
  const wasm = /^\s*type\s*=\s*["']wasm["']/m.test(manifest.toString("utf8"));
  return { entry, dir, manifest, wasm };
});

// Ask Cargo for the artifacts from this build, including fresh (cached) ones.
// Guessing target/... can pick up stale binaries with a custom target-dir.
const wasmPlugins = plugins.filter((plugin) => plugin.wasm);
const artifacts = new Map();
if (wasmPlugins.length > 0) {
  const args = [
    "build",
    "--release",
    "--target",
    WASM_TARGET,
    "--message-format=json-render-diagnostics",
    ...wasmPlugins.flatMap(({ entry }) => ["-p", `capscr-${entry.id}`]),
  ];
  console.log(`[build] cargo ${args.join(" ")}`);
  const output = execFileSync("cargo", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  for (const line of output.trim().split(/\r?\n/)) {
    const message = JSON.parse(line);
    if (message.reason !== "compiler-artifact") continue;
    const wasm = message.filenames.find((file) => file.endsWith(".wasm"));
    if (wasm) artifacts.set(message.target.name, wasm);
  }
}

// Prepare every archive before replacing any tracked output.
const archives = plugins.map(({ entry, dir, manifest, wasm }) => {
  const files = [{ name: "plugin.toml", body: manifest }];
  const readme = join(dir, "README.md");
  if (existsSync(readme)) {
    files.push({ name: "README.md", body: readFileSync(readme) });
  }
  if (wasm) {
    const { id } = entry;
    const wasmPath = artifacts.get(`capscr_${id.replace(/-/g, "_")}`);
    if (!wasmPath) throw new Error(`${id}: Cargo produced no WASM artifact`);
    files.push({ name: "plugin.wasm", body: readFileSync(wasmPath) });
  }

  const assetsDir = join(dir, "assets");
  if (existsSync(assetsDir) && statSync(assetsDir).isDirectory()) {
    for (const rel of walk(assetsDir, "")) {
      const abs = join(assetsDir, rel);
      files.push({
        name: `assets/${rel.split(sep).join("/")}`,
        body: readFileSync(abs),
      });
    }
  }

  return { entry, zipBytes: buildZip(files) };
});

// Keep byte-identical archives in place. A registry hash alone cannot tell
// whether a tracked ZIP was removed, corrupted, or replaced by a symlink.
const expected = new Map(archives.map(({ entry, zipBytes }) => {
  const name = `${entry.id}-${entry.version}.zip`;
  if (name.includes("/") || name.includes("\\")) {
    throw new Error(`Invalid archive filename: ${name}`);
  }
  return [name, zipBytes];
}));
if (expected.size !== archives.length) throw new Error("Duplicate archive filename");
const unchanged = new Set();
const obsolete = [];
const dirStat = lstatSync(distDir, { throwIfNoEntry: false });
if (dirStat?.isDirectory()) {
  for (const item of readdirSync(distDir, { withFileTypes: true })) {
    const path = join(distDir, item.name);
    const bytes = expected.get(item.name);
    if (bytes && item.isFile() && statSync(path).size === bytes.length) {
      try {
        if (readFileSync(path).equals(bytes)) {
          unchanged.add(item.name);
          continue;
        }
      } catch (error) {
        // An unreadable old ZIP can still be replaced if dist is writable.
        if (error.code !== "EACCES" && error.code !== "EPERM") throw error;
      }
    }
    obsolete.push(path);
  }
} else if (dirStat) {
  // Never follow a symlink (even a broken one) at the output directory.
  obsolete.push(distDir);
}
for (const path of obsolete) rmSync(path, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });

let registryDirty = false;
for (const { entry, zipBytes } of archives) {
  const name = `${entry.id}-${entry.version}.zip`;
  if (!unchanged.has(name)) {
    writeFileSync(join(distDir, name), zipBytes, { flag: "wx" });
  }

  const sha = createHash("sha256").update(zipBytes).digest("hex");
  const size = zipBytes.length;

  if (entry.sha256 !== sha || entry.size_bytes !== size) {
    entry.sha256 = sha;
    entry.size_bytes = size;
    registryDirty = true;
  }

  console.log(
    `[ok]   ${entry.id}-${entry.version}.zip · ${size} bytes · ${sha.slice(0, 12)}…`,
  );
}

if (registryDirty) {
  registry.updated_unix = Math.floor(Date.now() / 1000);
  writeFileSync(registryPath, JSON.stringify(registry, null, 2) + "\n");
  console.log("[ok]   registry.json updated");
} else {
  console.log("[ok]   registry.json already in sync");
}

// --- pure-JS zip writer ---------------------------------------------------

function buildZip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const nameBytes = Buffer.from(f.name, "utf8");
    const compressed = deflateRawSync(f.body);
    const crc = crc32(f.body);
    const useDeflate = compressed.length < f.body.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? compressed : f.body;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(payload.length, 18);
    lfh.writeUInt32LE(f.body.length, 22);
    lfh.writeUInt16LE(nameBytes.length, 26);
    lfh.writeUInt16LE(0, 28);
    parts.push(lfh, nameBytes, payload);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(payload.length, 20);
    cdh.writeUInt32LE(f.body.length, 24);
    cdh.writeUInt16LE(nameBytes.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);
    central.push(cdh, nameBytes);

    offset += lfh.length + nameBytes.length + payload.length;
  }

  const centralOffset = offset;
  const centralBuf = Buffer.concat(central);
  parts.push(centralBuf);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(centralOffset, 16);
  eocd.writeUInt16LE(0, 20);
  parts.push(eocd);

  return Buffer.concat(parts);
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function walk(dir, prefix) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    const rel = prefix ? join(prefix, name) : name;
    const s = statSync(abs);
    if (s.isDirectory()) {
      out.push(...walk(abs, rel));
    } else {
      out.push(rel);
    }
  }
  return out;
}
