import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from './index.js';

// Le handler lit `fetch` au moment de l'appel (global) : on le remplace pour
// le cas nominal, donc AUCUN appel réseau dans ces tests.
const ENV = { ACCESS_TOKEN: 'jeton', ANTHROPIC_API_KEY: 'sk-ant-test' };

const req = (path = '/v1/messages', opts = {}) =>
  new Request('https://passerelle.example' + path, opts);

test('OPTIONS renvoie 204 avec les en-têtes CORS', async () => {
  const resp = await worker.fetch(req('/v1/messages', { method: 'OPTIONS' }), ENV);
  assert.equal(resp.status, 204);
  assert.equal(resp.headers.get('access-control-allow-origin'), '*');
  assert.equal(resp.headers.get('access-control-allow-methods'), 'GET, POST, OPTIONS');
  assert.match(resp.headers.get('access-control-allow-headers'), /x-api-key/);
  assert.equal(resp.headers.get('access-control-max-age'), '86400');
});

test('/autre renvoie 404', async () => {
  const resp = await worker.fetch(req('/autre', { method: 'POST' }), ENV);
  assert.equal(resp.status, 404);
  const body = await resp.json();
  assert.equal(body.error.type, 'not_found');
  assert.equal(resp.headers.get('access-control-allow-origin'), '*'); // erreur aussi CORS
});

test('mauvais jeton renvoie 403', async () => {
  const resp = await worker.fetch(
    req('/v1/messages', { method: 'POST', headers: { 'x-api-key': 'faux' } }),
    ENV,
  );
  assert.equal(resp.status, 403);
  const body = await resp.json();
  assert.equal(body.error.type, 'forbidden');
});

test('ACCESS_TOKEN absent renvoie 500', async () => {
  const resp = await worker.fetch(
    req('/v1/messages', { method: 'POST', headers: { 'x-api-key': 'jeton' } }),
    { ANTHROPIC_API_KEY: 'sk-ant-test' }, // ACCESS_TOKEN manquant
  );
  assert.equal(resp.status, 500);
  const body = await resp.json();
  assert.equal(body.error.type, 'config');
});

test('ANTHROPIC_API_KEY absent renvoie 500', async () => {
  const resp = await worker.fetch(
    req('/v1/messages', { method: 'POST', headers: { 'x-api-key': 'jeton' } }),
    { ACCESS_TOKEN: 'jeton' }, // ANTHROPIC_API_KEY manquante
  );
  assert.equal(resp.status, 500);
  const body = await resp.json();
  assert.equal(body.error.type, 'config');
});

// Cas nominal : globalThis.fetch remplacé par un faux qui capture l'appel amont.
async function avecFauxFetch(fn) {
  const original = globalThis.fetch;
  const appels = [];
  globalThis.fetch = async (url, init) => {
    appels.push({ url, init });
    return new Response('ok', { status: 200 });
  };
  try {
    return await fn(appels);
  } finally {
    globalThis.fetch = original;
  }
}

test('cas nominal : l\'amont reçoit la vraie clé, sans authorization', async () => {
  await avecFauxFetch(async (appels) => {
    const resp = await worker.fetch(
      req('/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': 'jeton', authorization: 'Bearer jeton' },
        body: JSON.stringify({ model: 'm', max_tokens: 1, messages: [] }),
      }),
      ENV,
    );
    assert.equal(resp.status, 200);
    assert.equal(appels.length, 1);
    assert.equal(appels[0].url, 'https://api.anthropic.com/v1/messages');
    const h = new Headers(appels[0].init.headers);
    assert.equal(h.get('x-api-key'), 'sk-ant-test'); // clé réelle, pas le jeton
    assert.equal(h.get('authorization'), null); // supprimée
    assert.equal(h.get('anthropic-version'), '2023-06-01'); // valeur par défaut
    assert.equal(await resp.text(), 'ok');
  });
});

test('cas nominal : la réponse porte access-control-allow-origin: *', async () => {
  await avecFauxFetch(async () => {
    const resp = await worker.fetch(
      req('/v1/messages', { method: 'POST', headers: { 'x-api-key': 'jeton' }, body: '{}' }),
      ENV,
    );
    assert.equal(resp.status, 200);
    assert.equal(resp.headers.get('access-control-allow-origin'), '*');
  });
});