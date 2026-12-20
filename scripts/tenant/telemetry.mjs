import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const baselinePath = 'scripts/tenant/telemetry.baseline';
const settingsPath = 'packages/core/src/settings/list.ts';
const recordSetting = 'diagnostics.record';
const guardPath = 'deploy/no-telemetry.mjs';
const ignorePath = 'deploy/Dockerfile.dockerignore';
const kitSettings = [
  'VITE_OTEL_ENABLED',
  'VITE_SENTRY_DSN',
  'VITE_POSTHOG_PROJECT_TOKEN',
  'VITE_POSTHOG_HOST',
];
const scopes = [
  'server',
  'cli',
  'core',
  'app',
  'daemon',
  'local-brain',
  'node-sqlite-host',
  'sqlite-storage',
  'native-config',
  'desktop',
].map((name) => `packages/${name}/src`);
const excluded = [
  '*.test.*',
  '*.test-helper.*',
  '*.type-tests.ts',
  '*.stories.tsx',
  '*_tests.rs',
  '*/test-utils/*',
  '*/testing/*',
  '*/__tests__/*',
  '*/__fixtures__/*',
  '*/fixtures/*',
  '*/test/*',
].map((pattern) => `:(exclude)${pattern}`);
const access = 'env\\??(\\.|\\[[\'"`])';
const variable = `${access}[A-Z0-9_]*(TELEMETRY|OTEL|OTLP|TRACK|SINK|ANALYTICS|DIAG|REPORT|CAPTURE|METRIC|SENTRY|POSTHOG|USAGE|BEACON|FEEDBACK|CRASH)[A-Z0-9_]*`;
const anyVariable = `${access}[A-Z][A-Z0-9_]+`;
const localeVariable = /^(LANG|LC_[A-Z]+)$/;
const unpacked = '\\}[[:space:]]*=[[:space:]]*(process|import\\.meta)\\.env';
const scheme = '(https?|wss?)://';
const userInfo = `([^/?#@[:space:]'"\`]+@)?`;
const address = `${scheme}${userInfo}([A-Za-z0-9.-]+\\.[a-z]{2,}|[0-9]{1,3}(\\.[0-9]{1,3}){3})`;
const loopback = /^(127(\.[0-9]{1,3}){3}|0\.0\.0\.0)$/;
const builtAddress = `${scheme}\\$\\{`;
const call = `crashReporter\\.start\\(|startLocalCrashReporter\\(|Sentry\\.init\\(|posthog\\.init\\(|new OTLP[A-Za-z]*Exporter\\(|bootAutoUpdater\\(|import\\([[:space:]]*['"][^'"]*(sentry-sdk|telemetry-impl|posthog-js)`;
const moduleUse = `(from|import|require)[[:space:]]*\\(?[[:space:]]*['"][@a-z][^'"]*['"]`;
const moduleName =
  /opentelemetry|otel|otlp|telemetry|sentry|posthog|segment|analytics|amplitude|mixpanel|datadog|bugsnag|rollbar|newrelic|honeycomb|plausible|logrocket|fullstory|statsig|rudder|matomo|gtag|beacon|tracking|updater/i;
const kitKinds = ['switch', 'force', 'unset', 'pinned', 'holds', 'lacks'];
const sourceKinds = [
  'default',
  'read',
  'env',
  'unpack',
  'host',
  'built',
  'call',
  'module',
  'setting',
];
const kitScopes = ['deploy', 'scripts/tenant', '.gitea/workflows', '.github/workflows'];
const settingScopes = [
  '.',
  ...scopes,
  'scripts/tenant',
  '.changeset',
  '*.md',
  '*.mdx',
  '*.test.ts',
  '*.test.tsx',
  '*/tests/*',
].map((path, index) => (index ? `:(exclude)${path}` : path));
const envFiles = '**/.env*';
const kitExempt = /^(deploy\/docs\/|scripts\/tenant\/telemetry\.)/;

function settingDefaults(text) {
  const found = [];
  for (const block of text.split('defineSetting({\n').slice(1)) {
    const lines = block.slice(0, block.search(/^\}\);?$/m)).split('\n');
    const field = (key) => {
      const start = lines.findIndex((line) => line.startsWith(`  ${key}: `));
      if (start < 0) return undefined;
      const end = lines.findIndex((line, index) => index > start && /^ {2}[A-Za-z]/.test(line));
      return lines
        .slice(start, end < 0 ? undefined : end)
        .join(' ')
        .slice(key.length + 4)
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/,$/, '')
        .replace(/, \}/g, ' }')
        .replace(/, \]/g, ' ]');
    };
    const name = field('name')?.match(/^'([^']+)'$/)?.[1];
    const literal = field('default');
    if (!name || literal === undefined || literal === '')
      throw new Error(`a setting in ${settingsPath} has no plain name or no default`);
    found.push({ name, literal });
  }
  if (!found.some(({ name }) => name === recordSetting))
    throw new Error(`no ${recordSetting} setting found in ${settingsPath}`);
  return found.map(({ name, literal }) => `default\t${name}\t${literal}`);
}

export function sourceFacts(cwd, ref) {
  const git = (args, statuses = [0]) => {
    const output = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    if (output.error || !statuses.includes(output.status))
      throw new Error(
        `command failed: git ${args[0]} (exit ${output.status ?? 2})\n${output.stderr || output.error?.message || ''}`,
      );
    return output.stdout;
  };
  const grep = (flags, pattern, paths = [...scopes, ...excluded]) =>
    git(
      [
        'grep',
        '-I',
        ...flags,
        ...(ref ? [] : ['--untracked']),
        '-E',
        '-e',
        pattern,
        ...(ref ? [ref] : []),
        '--',
        ...paths,
      ],
      [0, 1],
    )
      .split('\n')
      .filter(Boolean);
  const settings = ref
    ? git(['show', `${ref}:${settingsPath}`])
    : readFileSync(join(cwd, settingsPath), 'utf8');
  const plain = (path) => (ref && path.startsWith(`${ref}:`) ? path.slice(ref.length + 1) : path);
  const counted = (values) => [
    ...values.reduce((counts, value) => counts.set(value, (counts.get(value) ?? 0) + 1), new Map()),
  ];
  const reads = grep(['-i', '-z', '--full-name'], variable).map((line) => {
    const [path, text] = line.split('\0');
    return `read\t${plain(path)}\t${text.trim().replace(/\s+/g, ' ').replace(new RegExp(scheme, 'g'), '')}`;
  });
  const names = grep(['-h', '-o'], anyVariable)
    .map((match) => match.match(/[A-Z][A-Z0-9_]+$/)[0])
    .filter((name) => !localeVariable.test(name))
    .map((name) => `env\t${name}`);
  const unpacks = grep(['-z', '--full-name'], unpacked).map((line) => {
    const [path, text] = line.split('\0');
    return `unpack\t${plain(path)}\t${text.trim().replace(/\s+/g, ' ')}`;
  });
  const hosts = counted(
    grep(['-h', '-o', '-i'], address)
      .map((match) =>
        match
          .replace(new RegExp(`^${scheme}`, 'i'), '')
          .replace(/^.*@/, '')
          .toLowerCase(),
      )
      .filter((host) => !loopback.test(host)),
  ).map(([host, count]) => `host\t${host}\t${count}`);
  const perFile = (kind, flags, pattern) =>
    grep([...flags, '-c', '--full-name'], pattern).map(
      (line) =>
        `${kind}\t${plain(line.slice(0, line.lastIndexOf(':')))}\t${line.slice(line.lastIndexOf(':') + 1)}`,
    );
  const built = perFile('built', ['-i'], builtAddress);
  const calls = perFile('call', [], call);
  const modules = grep(['-h', '-o'], moduleUse)
    .map((match) => match.match(/['"]([^'"]+)['"]$/)[1])
    .filter((name) => !name.startsWith('@/') && moduleName.test(name))
    .map((name) => `module\t${name}`);
  const buildSettings = kitSettings
    .flatMap((name) => grep(['-z', '--full-name'], name, settingScopes))
    .map((line) => {
      const [path, text] = line.split('\0');
      return `setting\t${plain(path)}\t${text.trim().replace(/\s+/g, ' ')}`;
    });
  return [
    ...new Set([
      ...settingDefaults(settings),
      ...reads,
      ...names,
      ...unpacks,
      ...hosts,
      ...built,
      ...calls,
      ...modules,
      ...buildSettings,
    ]),
  ].sort();
}

function readBaseline(root) {
  const lines = readFileSync(join(root, baselinePath), 'utf8').split('\n').filter(Boolean);
  for (const line of lines) {
    const fields = line.split('\t');
    if (
      ![...kitKinds, ...sourceKinds].includes(fields[0]) ||
      fields.length < 2 ||
      fields.some((field) => !field)
    )
      throw new Error(`invalid baseline line: ${line}`);
  }
  if (new Set(lines).size !== lines.length) throw new Error('the baseline repeats a line');
  return {
    kit: lines.filter((line) => kitKinds.includes(line.split('\t')[0])),
    source: lines.filter((line) => sourceKinds.includes(line.split('\t')[0])),
  };
}

function kitFiles(root) {
  return kitScopes
    .filter((scope) => existsSync(join(root, scope)))
    .flatMap((scope) =>
      readdirSync(join(root, scope), { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => relative(root, join(entry.parentPath, entry.name))),
    )
    .filter((path) => !kitExempt.test(path))
    .sort();
}

function kitProblems(root, kit, present) {
  const text = (path) => readFileSync(join(root, path), 'utf8');
  const literal = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const problems = [];
  const expect = (found, message) => {
    if (!found) problems.push(message);
  };
  if (kitKinds.some((kind) => !kit.some((line) => line.startsWith(`${kind}\t`))))
    throw new Error(`the baseline needs at least one line of each kind: ${kitKinds.join(', ')}`);
  for (const line of kit) {
    const [kind, name, value] = line.split('\t');
    if (['pinned', 'holds', 'lacks'].includes(kind) && value === undefined)
      throw new Error(`invalid baseline line: ${line}`);
    if (kind === 'pinned') {
      expect(
        present.includes(`default\t${name}\t${value}`),
        `${settingsPath} does not keep the default of ${name} at ${value}`,
      );
      continue;
    }
    if (kind === 'holds' || kind === 'lacks') {
      if (!existsSync(join(root, name))) {
        problems.push(`${name} does not exist`);
        continue;
      }
      if (kind === 'holds')
        expect(
          text(name)
            .split('\n')
            .some((entry) => entry.trim() === value),
          `${name} does not hold the line ${value}`,
        );
      else expect(!text(name).includes(value), `${name} holds the text ${value}`);
      continue;
    }
    if (kind === 'unset') {
      for (const path of kitFiles(root))
        expect(!text(path).includes(name), `${path} names the build setting ${name}`);
      expect(
        text(ignorePath).split('\n').includes(envFiles),
        `${ignorePath} does not hold the line ${envFiles}`,
      );
      continue;
    }
    if (kind === 'force') {
      expect(text(guardPath).includes(`'${name}'`), `${guardPath} does not force ${name}`);
      continue;
    }
    if (value === undefined) throw new Error(`invalid baseline line: ${line}`);
    expect(
      new RegExp(`^ {6}${literal(name)}: "${literal(value)}"$`, 'm').test(
        text('deploy/compose.yaml'),
      ),
      `deploy/compose.yaml does not set ${name} to ${value}`,
    );
    expect(
      new RegExp(`^ {4}${literal(name)}=${literal(value)}( \\\\)?$`, 'm').test(
        text('deploy/Dockerfile'),
      ),
      `deploy/Dockerfile does not set ${name} to ${value}`,
    );
    expect(
      new RegExp(`^ {2}--env ${literal(name)}=${literal(value)} \\\\$`, 'm').test(
        text('scripts/tenant/smoke.sh'),
      ),
      `scripts/tenant/smoke.sh does not set ${name} to ${value}`,
    );
    expect(
      text(guardPath).includes(`${name}: '${value}'`),
      `${guardPath} does not check ${name} for ${value}`,
    );
  }
  return problems;
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const [action = 'check', ...rest] = process.argv.slice(2);
  if (action === 'list' && (rest.length === 0 || (rest.length === 2 && rest[0] === '--ref'))) {
    process.stdout.write(`${sourceFacts(root, rest[1]).join('\n')}\n`);
    return 0;
  }
  if (!['check', 'update'].includes(action) || rest.length) {
    process.stderr.write('usage: telemetry.sh [check | update | list [--ref <revision>]]\n');
    return 2;
  }
  const baseline = readBaseline(root);
  const present = sourceFacts(root);
  if (action === 'update') {
    writeFileSync(join(root, baselinePath), `${[...baseline.kit, ...present].join('\n')}\n`);
    process.stdout.write(`telemetry: ${baselinePath} holds ${present.length} source facts\n`);
    return 0;
  }
  const problems = kitProblems(root, baseline.kit, present);
  const added = present.filter((line) => !baseline.source.includes(line));
  const removed = baseline.source.filter((line) => !present.includes(line));
  for (const problem of problems) process.stderr.write(`telemetry: ${problem}\n`);
  for (const line of added)
    process.stderr.write(`telemetry: in the source, not in the baseline: ${line}\n`);
  for (const line of removed)
    process.stderr.write(`telemetry: in the baseline, not in the source: ${line}\n`);
  if (problems.length || added.length || removed.length) return 1;
  process.stdout.write(
    `telemetry: ok (${baseline.kit.length} kit settings, ${present.length} source facts)\n`,
  );
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main();
  } catch (error) {
    process.stderr.write(`telemetry: ${error.message}\n`);
    process.exitCode = 2;
  }
}
