// Local fixture only. Never changes machine trust, account settings or DNS.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, get } from "node:https";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { digest, headers } from "../scripts/sitePackage.mjs";

const types = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".txt": "text/plain",
};

async function certificate() {
  const dir = await mkdtemp(join(tmpdir(), "sl-tls-"));
  try {
    const key = join(dir, "key.pem");
    const cert = execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-keyout",
        key,
        "-subj",
        "/CN=127.0.0.1",
        "-addext",
        "subjectAltName=IP:127.0.0.1",
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    const spki = new X509Certificate(cert).publicKey.export({ type: "spki", format: "der" });
    return {
      key: await readFile(key),
      cert,
      pin: createHash("sha256").update(spki).digest("base64"),
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function host(files) {
  const { key, cert, pin } = await certificate();
  let active = files;
  const requests = [];
  const server = createServer({ key, cert, minVersion: "TLSv1.2" }, (req, res) => {
    const path = req.url === "/" ? "/index.html" : req.url;
    requests.push(path);
    const bytes = active.get(path);
    if (req.method !== "GET" || path === "/_headers" || !bytes) {
      res.writeHead(404, { "Cache-Control": "no-store" }).end();
      return;
    }
    const etag = '"' + digest(bytes) + '"';
    const fields = {
      ...headers["/*"],
      "Content-Type": types[extname(path)] + "; charset=utf-8",
      "Cache-Control": "public, max-age=0, must-revalidate",
      ...(path.startsWith("/assets/") ? headers["/assets/*"] : {}),
      ETag: etag,
    };
    if (req.headers["if-none-match"] === etag) res.writeHead(304, fields).end();
    else res.writeHead(200, fields).end(bytes);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "https://127.0.0.1:" + server.address().port;
  function read(path, tag) {
    return new Promise((resolve, reject) => {
      get(
        origin + path,
        { ca: cert, agent: false, headers: tag ? { "If-None-Match": tag } : {} },
        (res) => {
          const chunks = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("end", () =>
            resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }),
          );
          res.on("error", reject);
        },
      ).on("error", reject);
    });
  }
  return {
    origin,
    pin,
    requests,
    read,
    activate(snapshot) {
      active = snapshot;
    },
    async close() {
      server.close();
      server.closeAllConnections();
      await once(server, "close");
    },
  };
}

export async function checkHost(server, files) {
  for (const [path, bytes] of files) {
    if (path === "/_headers") continue;
    const { body, headers: fields, status } = await server.read(path);
    assert.equal(status, 200);
    assert.equal(digest(body), digest(bytes));
    assert.ok(fields["content-type"].startsWith(types[extname(path)]));
    assert.match(
      fields["cache-control"],
      path.startsWith("/assets/") ? /immutable/ : /max-age=0, must-revalidate/,
    );
    assert.equal((await server.read(path, fields.etag)).status, 304);
  }
  for (const path of [
    "/_headers",
    "/api",
    "/sessions",
    "/studio",
    "/accuracy",
    "/diagnostics",
    "/legacy/runs.js",
    "/models/model.onnx",
    "/private.json",
    "/assets/unknown.js",
  ]) {
    assert.equal((await server.read(path)).status, 404);
  }
}

// Simulate a second atomic deploy entirely in memory. Never write the test revision to disk.
export async function rollback(server, files, page) {
  const a = await server.read("/");
  const entry = [...files.keys()].find((path) => path.endsWith(".js"));
  const changed = Buffer.concat([
    files.get(entry),
    Buffer.from("\ndocument.body.dataset.revision='fixture';"),
  ]);
  const path = "/assets/index-" + digest(changed).slice(0, 12) + ".js";
  const b = new Map(files);
  b.delete(entry);
  b.set(path, changed);
  b.set("/index.html", Buffer.from(a.body.toString().replace(entry, path)));
  server.activate(b);
  const next = await server.read("/", a.headers.etag);
  assert.equal(next.status, 200);
  await page.reload();
  await page.locator('body[data-revision="fixture"] main h1').waitFor();
  server.activate(files);
  const restored = await server.read("/", next.headers.etag);
  assert.equal(restored.status, 200);
  assert.equal(digest(restored.body), digest(a.body));
  await page.reload();
  await page.locator("main h1").waitFor();
  assert.equal(await page.locator("body").getAttribute("data-revision"), null);
  assert.equal((await server.read(path)).status, 404);
  await checkHost(server, files);
}
