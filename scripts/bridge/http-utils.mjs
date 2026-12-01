import { allowedOrigin, RequestError } from "./request-policy.mjs";

export function createMutationLock() {
  let chain = Promise.resolve();
  return function withLock(work) {
    const run = chain.then(work, work);
    chain = run.then(() => {}, () => {});
    return run;
  };
}

export async function readRequestBody(request, maxBytes = 128 * 1024) {
  const chunks = [];
  let total = 0;
  // Leave the socket open long enough for the caller to send a 413.
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > maxBytes) throw new RequestError(413, "body_too_large", "Request body is too large.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new RequestError(400, "invalid_json", "Request body must be valid JSON.");
  }
}

export function sendJson(response, status, payload, origin) {
  response.writeHead(status, {
    ...(allowedOrigin(origin) ? { "Access-Control-Allow-Origin": origin } : {}),
    Vary: "Origin",
    "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Request-Id",
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

export function sendHtml(response, status, markup) {
  response.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
  });
  response.end(`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Daybridge Calendar</title><style>body{margin:0;display:grid;min-height:100vh;place-items:center;background:#15161a;color:#f5f5f6;font:15px/1.6 system-ui,sans-serif}.card{width:min(360px,calc(100% - 40px));padding:28px;border:1px solid #30323a;border-radius:14px;background:#1e2026;box-shadow:0 18px 60px #0005}strong{display:block;font-size:20px;margin-bottom:8px}p{margin:0;color:#b7bac4}</style><main class="card">${markup}</main></html>`);
}
