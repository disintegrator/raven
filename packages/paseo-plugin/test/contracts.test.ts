import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contracts, METHOD_NAMES, rpc } from '../shared/contracts.ts';

// The rule Paseo 0.17.3 applies when a plugin registers an RPC (@getpaseo/plugin/dist/rpc.js).
const PASEO_RPC_NAME = /^[a-z][a-z0-9._-]*$/;

test('every RPC name is one Paseo accepts, and no two collide', () => {
  const names = [...METHOD_NAMES.map((m) => contracts[m].name), ...Object.values(rpc).map((c) => c.name)];
  for (const name of names) assert.match(name, PASEO_RPC_NAME, name);
  assert.equal(new Set(names).size, names.length);
  assert.equal(contracts['review.setPosition'].name, 'raven.review.set-position');
  assert.equal(contracts['nav.precise'].name, 'raven.nav.precise');
});
