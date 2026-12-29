import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { MAINNET_REFERENCE } from './mainnet-pins.mjs';
const local = name => new URL(name, import.meta.url);

test('standalone package is private and has no deployment script', () => {
  const pkg = JSON.parse(readFileSync(local('package.json'),'utf8'));
  assert.equal(pkg.name, 'sirius-cmc-api');
  assert.equal(pkg.version, '0.7.2');
  assert.equal(pkg.private, true);
  assert.equal(Object.keys(pkg.dependencies ?? {}).length, 0);
  assert.equal(Object.keys(pkg.devDependencies ?? {}).length, 0);
  assert.deepEqual(Object.keys(pkg.scripts).sort(), ['test','verify:offline']);
});
test('default fetch is unavailable in the offline test process', async () => {
  await assert.rejects(() => fetch('https://offline.invalid/'), /OFFLINE_ONLY/);
});
test('production pins cannot enable the reference collector', () => {
  assert.equal(MAINNET_REFERENCE.productionEnabled,false);
});
test('there is no active Wrangler config; the example remains fixture-only', () => {
  for (const name of ['wrangler.toml','wrangler.json','wrangler.jsonc']) {
    assert.equal(existsSync(local(name)),false);
  }
  const text = readFileSync(local('wrangler.fixture.example.toml'),'utf8');
  assert.match(text,/workers_dev = false/);
  assert.match(text,/preview_urls = false/);
  assert.match(text,/main = "signed-worker.mjs"/);
  assert.match(text,/REPLACE_ONLY_WITH_AUTHORIZED_ISOLATED_FIXTURE_NAMESPACE/);
  assert.doesNotMatch(text,/^FIXTURE_PUBLISHER_PUBLIC_KEY\s*=/m);
});
