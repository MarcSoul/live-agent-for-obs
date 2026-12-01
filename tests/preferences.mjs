import assert from 'node:assert/strict';
import {server} from '../server.mjs';

const origin = 'http://127.0.0.1:47831';
const call = (path, body) => fetch(origin + path, {method:'POST',
  headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)});
await new Promise(resolve => server.listen(47831,'127.0.0.1',resolve));
try {
  const unknown = await call('/auth/unknown',{});
  assert.equal(unknown.status,404);
  const initial = await call('/auth/preferences',{});
  assert.equal(initial.status,200);
  const prefs = await initial.json();
  assert.equal(prefs.reasoning,'default');
  assert.ok(prefs.levels.includes('high'));
  const changed = await call('/auth/preferences',{reasoning:'high'});
  assert.equal((await changed.json()).reasoning,'high');
  const status = await call('/plan',{prompt:'/reasoning'});
  assert.match((await status.json()).message,/^Razonamiento: high\b/);
  const invalid = await call('/auth/preferences',{reasoning:'invalid'});
  assert.equal(invalid.status,400);
} finally {
  await new Promise(resolve => server.close(resolve));
}
