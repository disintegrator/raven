// One native Blood binary for the machine building it. CI runs this on each platform.
// bun run build [--version v1.2.3] [--target linux-arm64] [--out dist]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const root = resolve(import.meta.dir, '..');
const host = `${process.platform}-${process.arch}`;
const { values: { version, target, out } } = parseArgs({
  options: {
    version: { type: 'string', default: 'dev' },
    target: { type: 'string', default: host },
    out: { type: 'string', default: 'dist' },
  },
});
if (!['linux-x64', 'linux-arm64', 'darwin-arm64'].includes(target) || target !== host) {
  throw new Error(`Build on the target platform: requested ${target}, running on ${host}`);
}
if (!/^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,63}$/.test(version)) throw new Error('Invalid --version');

const source = process.env.BLOOD_SRC;
if (!source) throw new Error('Set BLOOD_SRC to a checkout of github.com/anomalyco/blood at v0.0.28 (see blood/README.md)');
const src = resolve(source);
const notices = ['LICENSE', 'THIRD-PARTY-NOTICES.md', 'UNICODE-LICENSE.txt'].map(file => readFileSync(join(src, file), 'utf8').trim());
if (!notices[0]!.startsWith('MIT License') || !notices[1]!.includes('Third-Party Notices') || !notices[2]!.includes('UNICODE LICENSE V3')) {
  throw new Error('Unexpected Blood notices; check BLOOD_SRC');
}
// Only packages from this Blood tree are covered by these notices.
const lock = readFileSync(join(root, 'blood/package.lock'), 'utf8');
for (const dep of lock.split('LockedDep {').slice(1)) {
  if (!dep.includes('url: "https://github.com/anomalyco/blood.git"') || !dep.includes('commit: "c3b7430d145ebedb7248e0b92a86780d14c8c211"')) {
    throw new Error('New dependency or Blood version: check the third-party notices');
  }
}

const dest = resolve(root, out);
mkdirSync(dest, { recursive: true });
// Never empty a caller's output directory. Only replace our own files after the binary runs.
const stage = mkdtempSync(join(dest, '.build-'));
const name = `raven-${target}`;
const binary = join(stage, name);
const build = (...args: string[]) => execFileSync(process.execPath, args, {
  cwd: root, stdio: 'inherit', timeout: 600_000,
  env: {
    ...process.env, BLOOD_SRC: src, RAVEN_WEB_DIST: join(root, 'blood/web/dist'),
    // The default Linux targets can require AVX2 or dotprod. Ship binaries for the baseline CPU.
    ...(args[0] === 'blood/cli/build.ts' && process.platform === 'linux' && { BLOOD_CPU: 'generic' }),
  },
});
try {
  build('blood/web/build.ts');
  build('blood/cli/build.ts', '-o', binary, '--version', version);
  const reported = execFileSync(binary, ['--version'], { encoding: 'utf8', timeout: 5000 }).trim();
  if (reported !== `raven ${version}`) throw new Error(`Expected raven ${version}, got ${reported}`);
  const sum = createHash('sha256').update(readFileSync(binary)).digest('hex');
  writeFileSync(join(stage, 'SHA256SUMS'), `${sum}  ${name}\n`);
  writeFileSync(join(stage, 'LICENSE'), readFileSync(join(root, 'LICENSE')));
  writeFileSync(join(stage, 'THIRD-PARTY-NOTICES.md'), `# Raven: third-party notices\n\nBlood v0.0.28, its libraries and browser host: <https://github.com/anomalyco/blood/tree/v0.0.28>. The license and notices below are Blood's; the Unicode license follows them.\n\n${notices.join('\n\n')}\n`);
  for (const file of [name, 'LICENSE', 'THIRD-PARTY-NOTICES.md', 'SHA256SUMS']) renameSync(join(stage, file), join(dest, file));
  console.log(`Built ${join(dest, name)} (${reported})`);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
