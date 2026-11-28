const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const Module = require('node:module');
const compiled = ts.transpileModule(fs.readFileSync('src/iptvCore.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const core = new Module('iptvCore');
core._compile(compiled, 'iptvCore.js');
const { testSingleStream } = core.exports;
const channel = { url: 'https://example.com/live.m3u8', httpHeaders: { Referer: 'https://example.com' } };
const response = (status, text = '', type = 'application/vnd.apple.mpegurl') => ({
  status, ok: status >= 200 && status < 300, url: channel.url,
  headers: { get: () => type }, text: async () => text,
});

test('stream probes', async (t) => {
  const original = global.fetch;
  t.after(() => { global.fetch = original; });
  await t.test('HLS response time excludes segment download; no Range header', async () => {
    let calls = 0;
    global.fetch = async (_, options) => {
      assert.equal(options.headers.Range, undefined);
      assert.equal(options.headers.Referer, channel.httpHeaders.Referer);
      if (++calls === 1) return response(200, '#EXTM3U\nsegment.ts');
      await new Promise(r => setTimeout(r, 100));
      return response(200, '', 'video/mp2t');
    };
    const result = await testSingleStream(channel);
    assert.equal(result.status, 'online');
    assert.ok(result.latencyMs < 100);
  });
  await t.test('blocked/expired segment is inconclusive, not offline', async () => {
    let calls = 0;
    global.fetch = async () => ++calls === 1 ? response(200, '#EXTM3U\nsegment.ts') : response(403);
    assert.equal((await testSingleStream(channel)).status, 'não testado');
  });
  await t.test('transient network error retries', async () => {
    let calls = 0;
    global.fetch = async () => { if (++calls === 1) throw Error('network'); return { ...response(200, '', 'video/mp2t'), url: 'https://example.com/live.ts' }; };
    assert.equal((await testSingleStream({ ...channel, url: 'https://example.com/live.ts' })).status, 'online');
    assert.equal(calls, 2);
  });
  await t.test('repeated 404 confirms offline', async () => {
    global.fetch = async () => response(404);
    assert.equal((await testSingleStream(channel)).status, 'offline');
  });
  await t.test('timeout/network failure does not claim offline', async () => {
    global.fetch = async () => { throw Error('timeout'); };
    assert.equal((await testSingleStream(channel)).status, 'não testado');
  });
  await t.test('cancelled probes do not fetch', async () => {
    global.fetch = async () => { throw Error('should not fetch'); };
    const ctrl = new AbortController(); ctrl.abort();
    assert.equal((await testSingleStream(channel, ctrl.signal)).status, 'não testado');
  });
});
