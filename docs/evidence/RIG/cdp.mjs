// Raw CDP: evaluate a fetch in the app's WebView. Usage: node cdp.mjs <port>
const port = process.argv[2];
const targets = await (await fetch(`http://localhost:${port}/json`)).json();
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) pending.get(d.id)(d);
};
const send = (method, params) =>
  new Promise((res) => {
    const i = ++id;
    pending.set(i, res);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
const evalJs = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  return r.result?.result?.value ?? r.result;
};
const out = {};
out.origin = await evalJs('location.origin');
out.apiBase = await evalJs(
  `(async()=>{const r=await fetch('http://localhost:8793/health');return {status:r.status,body:await r.json()}})().catch(e=>({error:String(e)}))`,
);
out.loops = await evalJs(
  `(async()=>{const r=await fetch('http://localhost:8793/loops',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({start:{lat:51.4638,lng:-0.1502},targetMeters:3000,count:3})});const j=await r.json();return {status:r.status,cached:j.cached,error:j.error,candidates:(j.candidates||[]).map(c=>({seed:c.seed,distanceMeters:Math.round(c.distanceMeters),durationSeconds:Math.round(c.durationSeconds),points:c.coordinates.length,wayKinds:(c.wayKinds||[]).length}))}})().catch(e=>({error:String(e)}))`,
);
console.log(JSON.stringify(out, null, 2));
ws.close();
