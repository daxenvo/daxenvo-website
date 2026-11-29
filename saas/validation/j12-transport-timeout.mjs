// Production transport and native fetch, redirected exclusively to a loopback HTTP server.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { analyze } from '../src/lib/ai/analysis.server.ts';
import { openAITransport, openAIModel } from '../src/lib/ai/openai.server.ts';

const route = await readFile(new URL('../src/app/api/quote-requests/[id]/ai-analysis/route.ts', import.meta.url), 'utf8');
const deadline = Number(route.match(/openAITransport\(process\.env\.OPENAI_API_KEY!\),\s*(\d+),\s*"openai"/)?.[1]);
assert.equal(deadline, 15000);
let requests = 0;
let closed;
const disconnected = new Promise(resolve => { closed = resolve; });
const server = createServer((request, response) => {
  requests++;
  response.on('close', closed);
  request.resume();
  response.writeHead(200, {'Content-Type':'application/json'});
  response.write('{'); // Stalls after headers, during body consumption.
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const transport = openAITransport('fixture', (_, options) =>
    fetch('http://127.0.0.1:' + server.address().port, options));
  const ledger = {
    reserve: async () => ({ model:openAIModel, trace:randomUUID(), outputLimit:512 }),
    finish: async (_, state, input, output) => {
      assert.deepEqual([state,input,output], ['timeout',null,null]);
      return state;
    },
  };
  const started = performance.now();
  const result = await analyze(
    { actor:randomUUID(), company:randomUUID(), request:randomUUID(), operation:randomUUID() },
    { description:'Projet fictif', project_type:'Extension', budget:2000, city:'', requested_timeline:'' },
    ledger, transport, deadline, 'openai');
  const elapsed = Math.round(performance.now() - started);
  assert.equal(result.result?.analysePar,'regles');
  assert.ok(elapsed >= deadline - 100 && elapsed < deadline + 2000);
  const watchdog = setTimeout(() => closed(false), 1500);
  try { assert.notEqual(await disconnected, false); } finally { clearTimeout(watchdog); }
  assert.equal(requests, 1);
  console.log('Une requête locale, corps interrompu, repli J6 en %d ms.', elapsed);
} finally {
  server.closeAllConnections();
  server.close();
}
