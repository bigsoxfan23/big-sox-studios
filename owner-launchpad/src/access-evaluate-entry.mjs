// Task 12B: Worker entry for the sign-in check. NOT deployed. Public by design: Access
// must reach it, and it answers only requests that Access itself signed.
import { createEvaluator } from './access-evaluate.mjs';
import { unb64 } from './security.mjs';

export function createEvaluatorEntry(options) {
 const evaluate = createEvaluator(options);
 return { async fetch(request, env) {
  const copy = env.EVALUATE_LOG_SHAPE === 'names-only' && request.method === 'POST' ? request.clone() : null;
  const response = await evaluate(request, env);
  // Test aid: field NAMES of a request already proven to come from Access. Never values.
  if (copy && response.status === 200) try {
   const claims = JSON.parse(new TextDecoder().decode(unb64((await copy.json()).token.split('.')[1])));
   console.log(JSON.stringify({ claims: Object.keys(claims).sort(), identity: Object.keys(claims.identity).sort() }));
  } catch { /* A logging problem never changes the answer. */ }
  return response;
 } };
}
export default createEvaluatorEntry();
