// Golden test against the pressure-test change, speakeasy-api/gram#8377 (squash-merged as 9b16c1d3b9).
// Opt-in: runs when a clone of gram exists at PASEO_REVIEW_GRAM (default /tmp/paseo-review-scratch/gram).
// Use a throwaway clone, never a working checkout: one test writes to its .git/info/attributes.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ReviewEngine } from '../src/index.ts';

const GRAM = process.env.PASEO_REVIEW_GRAM ?? '/tmp/paseo-review-scratch/gram';
const skip = existsSync(join(GRAM, '.git')) ? false : `no gram clone at ${GRAM}`;
const target = { dir: GRAM, base: '1343e575e4', head: '9b16c1d3b9' };
const engine = new ReviewEngine();
after(() => engine.dispose());

const hasRef = (ref: string) => {
  try {
    execFileSync('git', ['-C', GRAM, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

test('a merged change offers no other base: against main today it is empty', { skip }, async () => {
  const s = await engine.open(target);
  assert.deepEqual(s.baseOptions.map((o) => o.ref), ['1343e575e4']);
});

test('gram#8377: removed code names the pull requests that wrote it', { skip }, async () => {
  const s = await engine.open(target);
  const b = await engine.blame(s.id, 'server/internal/netingress/attestation.go');
  const count = new Map<number, number>();
  for (let n = 79; n <= 94; n++) {
    const sha = b.runs.find((r) => n >= r.start && n <= r.end)!.sha;
    count.set(b.commits[sha]!.pr!, (count.get(b.commits[sha]!.pr!) ?? 0) + 1);
  }
  assert.deepEqual(Object.fromEntries(count), { 5922: 14, 5923: 2 });
  const h = await engine.lineHistory(s.id, 'server/cmd/gram/deps.go', 1423, 1599);
  assert.ok(h.entries.some((e) => e.commit.pr === 7265 && e.sweeping), 'the 1,315-file rename is folded');
  assert.equal(h.entries.at(-1)?.commit.pr, 3508, 'newPublishers was created in #3508');
});

// The bug report: clicking NewScanner in bufio.NewScanner (ci/cmd/shard/affected.go, #8975) opened
// server/internal/risk's NewScanner, the only same-named function in the repository.
const reportSkip = skip || (hasRef('c8795eb462') ? false : 'commit c8795eb462 (#8975) not in the clone');
test('gram#8975: a standard library name is outside the repository, not a same-named function in it', { skip: reportSkip }, async () => {
  const s = await engine.open({ dir: GRAM, base: 'c8795eb462~1', head: 'c8795eb462', reviewId: 'golden-8975' });
  const P = 'ci/cmd/shard/affected.go';
  const ns = await engine.lookup(s.id, 'NewScanner', { path: P, line: 46, col: 18 });
  assert.deepEqual(ns.definitions, []);
  assert.deepEqual([ns.outside?.module, ns.outside?.kind, ns.outside?.certain], ['bufio', 'std', true]);
  assert.ok(ns.references.length > 0 && ns.references.every((r) => r.text.includes('bufio.NewScanner')));
  const scan = await engine.lookup(s.id, 'Scan', { path: P, line: 47 });
  assert.deepEqual([scan.outside?.module, scan.outside?.via], ['bufio', 'scanner comes from bufio.NewScanner']);
  const affected = await engine.lookup(s.id, 'affected', { path: P, line: 128 });
  assert.deepEqual(affected.definitions.map((d) => `${d.path}:${d.line}`), [`${P}:128`]);
});

// tsnet-gw/ux was pushed on top of tsnet-gw/lib before either merged. Skipped once those branches go.
const stackSkip = skip || (hasRef('origin/tsnet-gw/ux') && hasRef('origin/tsnet-gw/lib') ? false : 'tsnet-gw branches not in the clone');
test('a stacked branch is offered the branch it builds on', { skip: stackSkip }, async () => {
  const s = await engine.open({ dir: GRAM, head: 'origin/tsnet-gw/ux', reviewId: 'golden-stack' });
  assert.equal(s.baseRef, 'origin/main');
  const parent = s.baseOptions.find((o) => o.kind === 'parent');
  assert.equal(parent?.ref, 'origin/tsnet-gw/lib');
  assert.equal(parent?.onDefault, false);
  assert.ok(parent!.total.files < s.total.files / 5, `${parent!.total.files} of ${s.total.files} files`);
});

const SHELF = [
  '.speakeasy/out.openapi.yaml',
  'client/dashboard/src/sdk/.speakeasy/gen.lock',
  'client/dashboard/src/sdk/src/models/components/createingressrequestbody.ts',
  'client/dashboard/src/sdk/src/models/components/networkingress.ts',
  'go.sum',
  'server/gen/http/network_ingress/client/encode_decode.go',
  'server/gen/http/network_ingress/client/types.go',
  'server/gen/http/network_ingress/server/encode_decode.go',
  'server/gen/http/network_ingress/server/types.go',
  'server/gen/http/openapi3.yaml',
  'server/gen/network_ingress/service.go',
  'server/internal/netingress/repo/queries.sql.go',
  'server/internal/networkingress/repo/queries.sql.go',
  'server/internal/tailnetgateway/repo/db.go',
  'server/internal/tailnetgateway/repo/models.go',
  'server/internal/tailnetgateway/repo/queries.sql.go',
  'server/internal/testenv/testrepo/queries.sql.go',
];

test('gram#8377: totals match git and GitHub', { skip }, async () => {
  const s = await engine.open(target);
  assert.deepEqual(s.total, { files: 119, additions: 13246, deletions: 374 });
});

test('gram#8377: the default shelf is exactly 17 files, each naming what decided', { skip }, async () => {
  const s = await engine.open(target);
  const skipped = s.files.filter((f) => f.disposition === 'skipped');
  assert.deepEqual(skipped.map((f) => f.path).sort(), SHELF);
  const kinds = skipped.reduce<Record<string, number>>((n, f) => ({ ...n, [f.decidedBy.kind]: (n[f.decidedBy.kind] ?? 0) + 1 }), {});
  assert.deepEqual(kinds, { attribute: 14, marker: 2, lockfile: 1 });
  for (const f of skipped.filter((x) => x.decidedBy.kind === 'attribute')) {
    assert.ok(f.decidedBy.kind === 'attribute' && f.decidedBy.pattern && f.decidedBy.line, `${f.path} names its pattern and line`);
  }
});

test('gram#8377: one personal rule un-shelves server/gen/http/openapi3.yaml', { skip }, async () => {
  const file = join(GRAM, '.git', 'info', 'attributes');
  const before = existsSync(file) ? readFileSync(file, 'utf8') : '';
  writeFileSync(file, 'server/gen/http/openapi3.yaml review=show\n');
  try {
    const s = await engine.open(target);
    assert.equal(s.skipped.files, 16);
    const f = s.files.find((x) => x.path === 'server/gen/http/openapi3.yaml')!;
    assert.deepEqual([f.disposition, f.generated], ['shown', true]);
  } finally {
    writeFileSync(file, before);
  }
});

test('gram#8377: segments cover every shown changed line exactly once', { skip }, async () => {
  const s = await engine.open(target);
  const segments = engine.segments(s.id);
  assert.equal(new Set(segments.map((x) => x.key)).size, segments.length, 'keys are unique');
  assert.equal(segments.reduce((n, x) => n + x.additions, 0), s.shown.additions);
  assert.equal(segments.reduce((n, x) => n + x.deletions, 0), s.shown.deletions);
  const keys = new Set(segments.map((x) => x.key));
  for (const key of [
    'server/internal/tailnetgateway/certificate.go#decide',
    'server/internal/tailnetgateway/certificate.go#apply',
    'server/internal/tailnetgateway/composite.go#(*CompositeProvisioner).Apply',
    'server/internal/netingress/queries.sql#GetActiveIngressesByDNSName',
    "server/internal/tailnetgateway/CERTIFICATES.md#Gateway certificates and Let's Encrypt limits",
  ]) assert.ok(keys.has(key), key);
});

test('gram#8377: a common name resolves to the definition next to where it was clicked', { skip }, async () => {
  const s = await engine.open({ ...target, head: 'WORKTREE' });
  const T = 'server/internal/tailnetgateway/';
  const apply = await engine.lookup(s.id, 'apply', { path: `${T}certificate.go`, line: 479 });
  assert.equal(`${apply.definitions[0]?.path}:${apply.definitions[0]?.line}`, `${T}certificate.go:207`);
  assert.ok(apply.references.some((r) => r.path === `${T}certificate.go` && r.line === 479 && r.changed));
  const sqlc = await engine.lookup(s.id, 'GetActiveIngressesByDNSName', { path: 'server/internal/netingress/lookup.go', line: 68 });
  assert.equal(`${sqlc.definitions[0]?.path}:${sqlc.definitions[0]?.line}`, 'server/internal/netingress/queries.sql:28', 'the sqlc query is the definition to review');
});

// The plan's navigation checks, through real gopls. Opt-in on top of the clone, with
// RAVEN_TEST_GRAM_LSP=1: gopls takes about half a minute to read gram and holds about 11 GiB.
const lspSkip = skip || (process.env.RAVEN_TEST_GRAM_LSP ? false : 'set RAVEN_TEST_GRAM_LSP=1 to run gopls on gram');
test('gram#8377 through gopls: implementers outside the change, and a query behind an interface', { skip: lspSkip, timeout: 600_000 }, async () => {
  const head = execFileSync('git', ['-C', GRAM, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  assert.ok(head.startsWith(target.head), `the clone must have ${target.head} checked out: a language server reads the files on disk`);
  const { defaultSettings, serverFor } = await import('../src/config/config.ts');
  const settings = defaultSettings(join(GRAM, '..', 'raven-config.toml'));
  // The clone is not a trusted mise project, and nothing may be fetched: use what is on this machine.
  settings.lsp.environment = 'none';
  serverFor(settings, 'go')!.env = { GOPROXY: 'off' };
  settings.lsp.servers = settings.lsp.servers.filter((s) => s.name === 'go');
  const lsp = new ReviewEngine({ settings, lsp: { tickMs: 2000 } });
  try {
    const s = await lsp.open(target);
    const lineOf = (path: string, needle: string, name: string) => {
      const lines = execFileSync('git', ['-C', GRAM, 'show', `${target.head}:${path}`], { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n');
      const i = lines.findIndex((l) => l.includes(needle));
      return { path, line: i + 1, col: lines[i]!.indexOf(needle) + needle.indexOf(name) };
    };
    const ask = async (name: string, from: { path: string; line: number; col: number }) => {
      let a = await lsp.precise(s.id, name, from, 20_000);
      for (let i = 0; i < 25 && a.status === 'pending'; i++) a = await lsp.precise(s.id, name, from, 20_000);
      assert.equal(a.status, 'ready', a.note);
      return a.result!;
    };
    const began = Date.now();
    const provisioner = await ask('NetworkIngressProvisioner', lineOf('server/internal/k8s/network_ingress_provisioner.go', 'type NetworkIngressProvisioner interface', 'NetworkIngressProvisioner'));
    const history = provisioner.implementations!.find((i) => /type historyIngressProvider struct/.test(i.text));
    assert.ok(history, 'historyIngressProvider implements the interface');
    assert.deepEqual([history.path, history.inChange], ['server/internal/background/network_ingress_history_setup_test.go', false], 'and it is outside the change');
    assert.ok(provisioner.implementations!.some((i) => i.changed), 'others are part of it');

    // The call goes through a hand-written interface; the generated method implements it; the query is the source.
    const query = await ask('GetActiveIngressesByDNSName', lineOf('server/internal/netingress/lookup.go', 'l.repo.GetActiveIngressesByDNSName', 'GetActiveIngressesByDNSName'));
    assert.deepEqual([query.definitions[0]!.path, query.definitions[0]!.line], ['server/internal/netingress/queries.sql', 28]);
    assert.equal(query.preview!.path, 'server/internal/netingress/queries.sql');
    assert.ok(query.implementations!.some((i) => i.path.endsWith('repo/queries.sql.go') && i.generated));

    await new Promise((r) => setTimeout(r, 4500));
    const status = await lsp.lspStatus(s.id);
    console.log(`  gopls on gram: first answer after ${((Date.now() - began - 4500) / 1000).toFixed(0)} s, holding ${(status.used / 1024 ** 3).toFixed(1)} GiB`);
    assert.deepEqual(status.servers.map((x) => [x.name, x.state]), [['go', 'ready']]);
  } finally {
    await lsp.dispose();
  }
});
