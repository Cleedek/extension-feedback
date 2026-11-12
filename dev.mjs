// Local preview of the Worker without Cloudflare: `npm run dev`, then open
// http://localhost:8790/bye?ext=edge-trim&v=1.2.0&lang=cs
// Mail is printed here instead of being sent. FAIL=1 makes every send fail, to see the error screen.
import http from 'node:http';
import worker from './src/index.js';
import { localD1 } from './test/d1.mjs';
import { seed } from './test/seed.mjs';

const PORT = Number(process.env.PORT) || 8790;
// The dashboard: http://localhost:8790/admin, password "dev". SEED=1 fills it with made-up reports.
const env = {
  DB: localD1(),
  ADMIN_PASSWORD: 'dev',
  TO: 'owner@example.com',
  FROM: 'feedback@cleedek.com',
  LIMIT: { limit: async () => ({ success: true }) },
  EMAIL: {
    send: async (mail) => {
      if (process.env.FAIL) throw new Error('fake failure');
      console.log('\n--- mail ---\n' + JSON.stringify(mail, null, 2));
    },
  },
};

if (process.env.SEED) await seed(env);

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks);
  const request = new Request(`http://localhost:${PORT}${req.url}`, { method: req.method, headers: req.headers, body });
  const response = await worker.fetch(request, env);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(PORT, () => console.log(`http://localhost:${PORT}/bye?ext=edge-trim&v=1.2.0&lang=cs`));
