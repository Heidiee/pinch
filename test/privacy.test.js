'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/server/app');
const { supabaseVerifier } = require('../src/server/auth');

// In-memory collection that understands the filters the routes use ({ field: value } and $exists).
function memoryCollection() {
  const docs = [];
  const matches = (doc, filter) => Object.entries(filter).every(([key, value]) =>
    value && typeof value === 'object' && '$exists' in value ? (key in doc) === value.$exists : doc[key] === value);
  return {
    docs,
    find: (filter) => ({ sort: () => ({ toArray: async () => docs.filter((d) => matches(d, filter)).map((d) => ({ ...d })) }) }),
    async findOne(filter) { const d = docs.find((x) => matches(x, filter)); return d ? { ...d } : null; },
    async insertOne(doc) { const _id = `id${docs.length + 1}`; docs.push({ ...doc, _id }); return { insertedId: _id }; },
    async findOneAndUpdate(filter, { $set }) { const d = docs.find((x) => matches(x, filter)); if (!d) return null; Object.assign(d, $set); return { ...d }; },
    async updateOne(filter, { $set }) { const d = docs.find((x) => matches(x, filter)); if (d) Object.assign(d, $set); else docs.push({ ...filter, ...$set }); return {}; },
    async deleteOne(filter) { const i = docs.findIndex((x) => matches(x, filter)); if (i !== -1) docs.splice(i, 1); return { deletedCount: i === -1 ? 0 : 1 }; }
  };
}

const servers = [];
async function start(app) {
  const server = app.listen(0, '127.0.0.1');
  servers.push(server);
  await new Promise((resolve) => server.once('listening', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}
after(async () => { await Promise.all(servers.map((s) => new Promise((resolve) => s.close(resolve)))); });

// Pretend Supabase: two valid tokens, one per user.
const TOKENS = { 'token-a': 'user-a', 'token-b': 'user-b' };
const verifyUser = async (token) => TOKENS[token] || null;

function client(base, token) {
  const headers = { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) };
  return {
    get: (path) => fetch(base + path, { headers }),
    send: (method, path, body) => fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  };
}

test('each user only sees, edits and deletes their own items', async () => {
  const items = memoryCollection();
  items.docs.push({ _id: 'old', name: 'From before accounts' }); // no owner
  const base = await start(createApp(items, memoryCollection(), { verifyUser }));
  const a = client(base, 'token-a');
  const b = client(base, 'token-b');

  const created = await a.send('POST', '/api/items', { name: 'Camera' });
  assert.equal(created.status, 201);
  const { item } = await created.json();
  assert.equal(item.userId, undefined, 'the owner id is not sent back');
  assert.equal(items.docs.find((d) => d.name === 'Camera').userId, 'user-a');

  assert.deepEqual((await (await a.get('/api/items')).json()).items.map((i) => i.name), ['Camera']);
  assert.deepEqual((await (await b.get('/api/items')).json()).items, []);

  assert.equal((await b.send('PATCH', `/api/items/${item.id}`, { name: 'Stolen' })).status, 404);
  assert.equal((await b.send('DELETE', `/api/items/${item.id}`)).status, 404);
  assert.equal(items.docs.find((d) => d._id === item.id).name, 'Camera');

  assert.equal((await a.send('PATCH', `/api/items/${item.id}`, { name: 'Film camera' })).status, 200);
  assert.equal((await a.send('DELETE', `/api/items/${item.id}`)).status, 204);
});

test('requests without a valid login are refused', async () => {
  const base = await start(createApp(memoryCollection(), memoryCollection(), { verifyUser }));
  assert.equal((await client(base).get('/api/items')).status, 401);
  assert.equal((await client(base, 'forged').get('/api/items')).status, 401);
  assert.equal((await client(base).get('/api/settings')).status, 401);
  assert.equal((await fetch(`${base}/api/config`)).status, 200, 'the login screen can still load its config');
});

test('each user has their own settings', async () => {
  const base = await start(createApp(memoryCollection(), memoryCollection(), { verifyUser }));
  const a = client(base, 'token-a');
  const b = client(base, 'token-b');
  const saved = await a.send('PUT', '/api/settings', { categories: [{ name: 'Pets', color: 'blue' }] });
  assert.equal(saved.status, 200);
  assert.deepEqual((await (await a.get('/api/settings')).json()).settings.categories, [{ name: 'Pets', color: 'blue' }]);
  assert.notDeepEqual((await (await b.get('/api/settings')).json()).settings.categories, [{ name: 'Pets', color: 'blue' }]);
});

test('with login off, owned items stay hidden', async () => {
  const items = memoryCollection();
  items.docs.push({ _id: 'shared', name: 'Shared' }, { _id: 'mine', name: 'Private', userId: 'user-a' });
  const base = await start(createApp(items, memoryCollection(), { verifyUser: null }));
  assert.deepEqual((await (await client(base).get('/api/items')).json()).items.map((i) => i.name), ['Shared']);
});

test('asks Supabase who a token belongs to, and remembers the answer briefly', async () => {
  let calls = 0;
  const fakeFetch = async (url, { headers }) => {
    calls++;
    assert.equal(url, 'https://example.supabase.co/auth/v1/user');
    assert.equal(headers.apikey, 'anon');
    if (headers.Authorization === 'Bearer good') return { ok: true, status: 200, json: async () => ({ id: 'user-a' }) };
    return { ok: false, status: 401, json: async () => ({}) };
  };
  const verify = supabaseVerifier('https://example.supabase.co/', 'anon', fakeFetch);
  assert.equal(await verify('good'), 'user-a');
  assert.equal(await verify('good'), 'user-a');
  assert.equal(calls, 1);
  assert.equal(await verify('bad'), null);
});
