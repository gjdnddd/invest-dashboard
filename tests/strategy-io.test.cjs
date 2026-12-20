'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { read, readText } = require('../scripts/strategy-io.cjs');

test('Gist history reads the complete raw document when the inline file is truncated', async t => {
  const url = 'https://gist.githubusercontent.com/example/raw/history.json';
  const body = '{"version":1,"snapshots":[],"seedChanges":[]}';
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response(body));
  const gist = { files: { 'history.json': { content: '{', truncated: true, raw_url: url } } };
  assert.equal(await readText(gist, 'history.json'), body);
  assert.deepEqual(await read(gist, 'history.json'), JSON.parse(body));
  assert.equal(fetchMock.mock.calls[0].arguments[0], url);
  assert.equal(await readText(gist, 'absent.json'), null);
});
