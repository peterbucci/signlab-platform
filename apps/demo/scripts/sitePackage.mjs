import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { staticFiles } from "./checkRelease.mjs";

const app = fileURLToPath(new URL("../", import.meta.url));
export const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

// One policy for the local HTTPS rehearsal and Netlify's generated _headers control file.
// HTML inherits the host's default browser revalidation. Only fingerprinted assets persist.
export const headers = {
  "/*": {
    "Content-Security-Policy":
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; worker-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
  },
  "/assets/*": { "Cache-Control": "public, max-age=31536000, immutable" },
};

async function notices() {
  const sources = [
    "LICENSE",
    ...[
      "react",
      "react-dom",
      "scheduler",
      "react-router",
      "react-router-dom",
      "cookie",
      "set-cookie-parser",
    ].map(
      (name) =>
        "node_modules/" + name + "/LICENSE" + (name.startsWith("react-router") ? ".md" : ""),
    ),
  ];
  const texts = await Promise.all(
    sources.map(async (path) => {
      const text = await readFile(join(app, path), "utf8");
      return (path.split("/")[1] ?? "SignLab") + "\n" + text.replaceAll("\r\n", "\n").trim();
    }),
  );
  return Buffer.from(texts.join("\n\n") + "\n");
}

export async function candidate() {
  const files = await staticFiles(join(app, "dist"));
  const lines = Object.entries(headers).flatMap(([path, values]) => [
    path,
    ...Object.entries(values).map(([key, value]) => "  " + key + ": " + value),
  ]);
  files.set("/_headers", Buffer.from(lines.join("\n") + "\n"));
  files.set("/notices.txt", await notices());
  return files;
}

export function inventory(files) {
  return {
    format: "signlab-static/1",
    files: [...files.keys()]
      .sort()
      .map((path) => ({ path, bytes: files.get(path).length, sha256: digest(files.get(path)) })),
  };
}

const pin = JSON.parse(await readFile(join(app, "release-inventory.json"), "utf8"));
export function verify(files) {
  assert.deepEqual(inventory(files), pin, "Static package differs from reviewed inventory");
}

// Never copy a directory wholesale. Recheck even the host controls and reject extra files,
// symlinks and unlisted directories on disk immediately before handoff.
export async function stage(folder, files) {
  verify(files);
  await mkdir(folder);
  await mkdir(join(folder, "assets"));
  for (const [path, bytes] of files) await writeFile(join(folder, path), bytes, { flag: "wx" });
}

export async function inspect(folder) {
  const files = new Map();
  for (const prefix of ["/", "/assets/"]) {
    const dir = join(folder, prefix);
    assert.ok((await lstat(dir)).isDirectory());
    for (const name of await readdir(dir)) {
      const path = prefix + name;
      if (path === "/assets") continue;
      const expected = pin.files.find((entry) => entry.path === path);
      assert.ok(expected, "Unexpected release entry");
      const file = join(folder, path);
      const info = await lstat(file);
      assert.ok(info.isFile() && info.size === expected.bytes, "Invalid release entry");
      files.set(path, await readFile(file));
    }
  }
  verify(files);
  return files;
}
