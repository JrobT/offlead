// Static server for preview.html with HTTP Range support (PMTiles needs it).
//   pnpm --filter @offlead/pipeline preview     -> http://localhost:5178
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 5178);
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.pmtiles': 'application/octet-stream',
  '.json': 'application/json',
};

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const rel = url.pathname === '/' ? '/preview.html' : decodeURIComponent(url.pathname);
  const file = normalize(join(ROOT, rel));
  const allowed = file === join(ROOT, 'preview.html') || file.startsWith(join(ROOT, 'out') + '/');
  const info = allowed ? await stat(file).catch(() => null) : null;
  if (!info?.isFile()) {
    res.writeHead(404).end('not found');
    return;
  }
  const ext = file.slice(file.lastIndexOf('.'));
  const headers: Record<string, string | number> = {
    'Content-Type': TYPES[ext] ?? 'application/octet-stream',
    'Accept-Ranges': 'bytes',
  };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (range) {
    const start = range[1] ? Number(range[1]) : Math.max(0, info.size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), info.size - 1) : info.size - 1;
    res.writeHead(206, {
      ...headers,
      'Content-Range': `bytes ${start}-${end}/${info.size}`,
      'Content-Length': end - start + 1,
    });
    createReadStream(file, { start, end }).pipe(res);
  } else {
    res.writeHead(200, { ...headers, 'Content-Length': info.size });
    createReadStream(file).pipe(res);
  }
}).listen(PORT, () => console.log(`preview on http://localhost:${PORT}`));
