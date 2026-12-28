// Local copy of the site: static files, the API, and a file-based Blobs server.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { BlobsServer } from '@netlify/blobs/server';

// The emulator checks and writes in separate steps; production does both at once. Queue writes to match.
const put = BlobsServer.prototype.put;
let queue = Promise.resolve();
BlobsServer.prototype.put = function (req) { return (queue = queue.then(() => put.call(this, req), () => put.call(this, req))); };

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const root = new URL('../public/', import.meta.url).pathname;

export async function start(port = 8888) {
  process.env.ADMIN_PASSWORD ||= 'test';
  const blobs = new BlobsServer({ directory: mkdtempSync(join(tmpdir(), 'blobs-')), token: 't', logger() {} });
  const { port: bp } = await blobs.start();
  const edge = `http://localhost:${bp}`;
  process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: edge, uncachedEdgeURL: edge, token: 't', siteID: 'dev' })).toString('base64');
  const { default: api } = await import('../netlify/functions/api.mjs');
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname.startsWith('/api/')) {
      const parts = [];
      for await (const c of req) parts.push(c);
      const r = await api(new Request(url, { method: req.method, headers: req.headers, body: parts.length ? Buffer.concat(parts) : undefined }));
      res.writeHead(r.status, Object.fromEntries(r.headers));
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    let p = normalize(url.pathname);
    if (p.endsWith('/')) p += 'index.html';
    if (!extname(p)) p += '.html';
    try {
      const data = await readFile(join(root, p));
      res.writeHead(200, { 'content-type': TYPES[extname(p)] || 'application/octet-stream' });
      res.end(data);
    } catch { res.writeHead(404); res.end('Not found'); }
  });
  await new Promise((r) => server.listen(port, r));
  return { url: `http://localhost:${server.address().port}`, async stop() { server.closeAllConnections(); server.close(); await blobs.stop(); } };
}
if (import.meta.url === `file://${process.argv[1]}`) start(+process.env.PORT || 8888).then((s) => console.log(s.url));
