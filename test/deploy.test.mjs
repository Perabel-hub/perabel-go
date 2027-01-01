import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const service = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).name.replace('@perabel/', '');
const repository = 'Perabel-hub/perabel-' + service.replace('-server', '');
const script = fileURLToPath(new URL('../scripts/deploy.sh', import.meta.url));
const commit = 'a'.repeat(40);
const linux = { skip: process.platform === 'win32' ? 'Deployment shell tests run on Linux CI.' : false };

function fixture(t, { envFile = true, checkout = true, ...overrides } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'perabel-deploy-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const bin = join(home, 'mock-bin'), backend = join(home, 'backend'), project = join(home, service);
  mkdirSync(bin);
  mkdirSync(backend);
  writeFileSync(join(backend, 'docker-compose.yaml'), 'name: perabel\n');
  if (envFile) writeFileSync(join(backend, '.env'), 'NATS_TOKEN=test-only\n');
  if (checkout) {
    mkdirSync(join(project, '.git'), { recursive: true });
    writeFileSync(join(project, 'package-lock.json'), '{}\n');
  }
  const log = join(home, 'commands.log');
  writeFileSync(log, '');
  const mocks = {
    git: `#!/usr/bin/env bash
set -eu
printf 'git %s\n' "$*" >> "$DEPLOY_LOG"
if [[ "$1" == clone ]]; then
  target="\${!#}"
  mkdir -p "$target/.git"
  printf '{}\n' > "$target/package-lock.json"
  exit 0
fi
if [[ "$1" == -C ]]; then shift 2; fi
case "$1" in
  rev-parse) printf '%s\n' "$MOCK_REMOTE_SHA" ;;
  status) printf '%s' "\${MOCK_DIRTY:-}" ;;
esac
`,
    docker: `#!/usr/bin/env bash
set -eu
printf 'docker %s\n' "$*" >> "$DEPLOY_LOG"
case " $* " in
  *" image inspect "*) exit "\${MOCK_IMAGE_EXIT:-0}" ;;
  *" config --services "*) printf 'backend\nnats\n%s\n' "$MOCK_SERVICE"; sleep .05; printf 'later-server\n' ;;
  *" ps --status running --services nats "*)
    if [[ "$MOCK_NATS_RUNNING" == 1 ]]; then printf 'nats\n'; fi ;;
  *" up "*) exit "$MOCK_UP_EXIT" ;;
  *" logs "*) printf 'Worker health check failed.\n' ;;
esac
`,
    flock: `#!/usr/bin/env bash
printf 'flock %s\n' "$*" >> "$DEPLOY_LOG"
exit "$MOCK_LOCK_EXIT"
`,
  };
  for (const [name, content] of Object.entries(mocks)) writeFileSync(join(bin, name), content, { mode: 0o755 });
  const env = {
    ...process.env, HOME: home, PATH: bin + ':' + process.env.PATH, DEPLOY_LOG: log,
    MOCK_SERVICE: service, MOCK_REMOTE_SHA: commit, MOCK_NATS_RUNNING: '1',
    MOCK_UP_EXIT: '0', MOCK_LOCK_EXIT: '0', ...overrides,
  };
  return {
    home, project,
    run: (sha = commit, repo = repository) => {
      const result = spawnSync('bash', [script, sha, repo], { env, encoding: 'utf8', timeout: 15_000 });
      if (result.error) throw result.error;
      return result;
    },
    commands: () => readFileSync(log, 'utf8').trim().split('\n').filter(Boolean),
  };
}

test('deployment script has valid Bash syntax', linux, () => {
  const result = spawnSync('bash', ['-n', script], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

test('deploys the tested commit and waits for only this game in the central Compose stack', linux, t => {
  const f = fixture(t), result = f.run(), commands = f.commands();
  assert.equal(result.status, 0, result.stderr);
  assert.ok(commands[0].startsWith('flock '), 'lock must precede Git and Docker mutations');
  assert.ok(commands.includes('git -C ' + f.project + ' reset --hard ' + commit));
  const updates = commands.filter(line => line.includes(' up '));
  assert.equal(updates.length, 1);
  assert.ok(updates[0].includes('--project-directory ' + join(f.home, 'backend')));
  assert.ok(updates[0].endsWith('up -d --no-build --no-deps --wait --wait-timeout 120 ' + service));
  assert.ok(!commands.some(line => / --remove-orphans| down(?: |$)/.test(line)));
  const image = repository.replace('Perabel-hub/', ''), built = image + ':master-' + commit;
  assert.ok(commands.indexOf('docker tag ' + built + ' ' + image + ':local') < commands.indexOf(updates[0]));
  assert.ok(commands.includes('docker tag ' + built + ' ' + image + ':local'));
  assert.equal(commands.at(-1), 'docker image rm ' + built);
});

test('a missing image keeps the current container and checkout', linux, t => {
  const f = fixture(t, { MOCK_IMAGE_EXIT: '1' }), result = f.run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Missing perabel-/);
  assert.ok(!f.commands().some(line => / reset | up | tag /.test(line)));
});

test('clones a new public checkout into the canonical server directory', linux, t => {
  const f = fixture(t, { checkout: false }), result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.ok(f.commands().includes('git clone --branch master --single-branch https://github.com/' + repository + '.git ' + f.project));
});

test('skips a superseded commit without resetting Git or recreating a container', linux, t => {
  const f = fixture(t, { MOCK_REMOTE_SHA: 'b'.repeat(40) }), result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Skipping an outdated deployment/);
  assert.ok(!f.commands().some(line => / reset | up /.test(line)));
});

test('missing central configuration fails before any Git or Docker command', linux, t => {
  const f = fixture(t, { envFile: false }), result = f.run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Prepare ~\/backend/);
  assert.deepEqual(f.commands(), []);
});

test('a stopped NATS service prevents checkout changes and deployment', linux, t => {
  const f = fixture(t, { MOCK_NATS_RUNNING: '0' }), result = f.run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Start the central NATS/);
  assert.ok(!f.commands().some(line => line.startsWith('git ') || line.includes(' up ')));
});

test('local checkout edits are preserved instead of being overwritten', linux, t => {
  const f = fixture(t, { MOCK_DIRTY: ' M src/main.ts' }), result = f.run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /has local changes/);
  assert.ok(!f.commands().some(line => / reset | up /.test(line)));
});

test('an unhealthy replacement fails deployment and prints only this game service log', linux, t => {
  const f = fixture(t, { MOCK_UP_EXIT: '1' }), result = f.run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Worker health check failed/);
  assert.ok(f.commands().some(line => line.endsWith('logs --tail 100 ' + service)));
  assert.doesNotMatch(result.stdout, /Deployed /);
});

test('a busy deployment lock blocks all Git and Compose operations', linux, t => {
  const f = fixture(t, { MOCK_LOCK_EXIT: '1' }), result = f.run();
  assert.notEqual(result.status, 0);
  assert.ok(f.commands()[0].startsWith('flock '));
  assert.ok(f.commands().slice(1).every(line => line.startsWith('docker image rm ')));
});

test('invalid deployment arguments cannot invoke Git or Docker', linux, t => {
  const f = fixture(t);
  for (const [sha, repo] of [['bad-sha', repository], [commit, '../unexpected']]) {
    const result = f.run(sha, repo);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Invalid deployment/);
  }
  assert.deepEqual(f.commands(), []);
});
