import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

const requests = new AsyncLocalStorage();
const stages = new Set([
  'request', 'static', 'session', 'oauth.exchange', 'oauth.refresh', 'oauth.callback',
  'dashboard', 'hevy.read', 'hevy.write', 'model', 'approval'
]);
const categories = new Set([
  'unexpected', 'request_rejected', 'upstream_http', 'transport', 'timeout',
  'invalid_json', 'invalid_response', 'invalid_reason', 'refusal'
]);

export function withDiagnostics(handler, sink) {
  return (req, res) => {
    const requestId = randomUUID();
    res.setHeader('X-Request-Id', requestId);
    return requests.run({ requestId, sink, reported:false }, () => handler(req, res));
  };
}

// Only emit a server ID and closed-vocabulary metadata. Never serialize an Error or request.
export function diagnose(stage, category, status) {
  const context = requests.getStore();
  if (!context || context.reported) return;
  const event = {
    requestId:context.requestId,
    stage:stages.has(stage) ? stage : 'request',
    category:categories.has(category) ? category : 'unexpected',
    status:Number.isInteger(status) && status>=100 && status<=599 ? status : 500
  };
  context.reported=true;
  try { context.sink(JSON.stringify(event)); }
  catch { /* A broken log sink must not change the result of an approval. */ }
}

export function transportFailure(stage,error) {
  if(error?.name==='TimeoutError') diagnose(stage,'timeout',504);
  else if (error instanceof SyntaxError) diagnose(stage,'invalid_json',502);
  else diagnose(stage,'transport',502);
}
