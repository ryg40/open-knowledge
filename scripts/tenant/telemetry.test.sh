#!/bin/sh
set -eu
export LC_ALL=C

repo_root=$(CDPATH='' cd "$(dirname "$0")/../.." && pwd)
tmp=$(mktemp -d "${TMPDIR:-/tmp}/ok-telemetry-test.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
repo=$tmp/repo
check=$repo/scripts/tenant/telemetry.sh
mkdir -p "$repo/deploy" "$repo/scripts/tenant"
cp "$repo_root/deploy/Dockerfile" "$repo_root/deploy/Dockerfile.dockerignore" "$repo_root/deploy/compose.yaml" "$repo_root/deploy/no-telemetry.mjs" "$repo/deploy/"
cp "$repo_root/scripts/tenant/telemetry.sh" "$repo_root/scripts/tenant/telemetry.mjs" "$repo_root/scripts/tenant/smoke.sh" "$repo/scripts/tenant/"
awk -F '\t' '$1 == "switch" || $1 == "force" || $1 == "unset" || $1 == "pinned" || $1 == "holds" || $1 == "lacks"' "$repo_root/scripts/tenant/telemetry.baseline" > "$repo/scripts/tenant/telemetry.baseline"
for path in packages/core/src/settings/list.ts packages/core/src/constants/product.ts packages/server/src/telemetry.ts packages/app/src/telemetry.ts $(awk -F '\t' '$1 == "holds" || $1 == "lacks" { print $2 }' "$repo/scripts/tenant/telemetry.baseline" | sort -u); do
  mkdir -p "$repo/$(dirname "$path")"
  cp "$repo_root/$path" "$repo/$path"
done
mkdir -p "$repo/packages/daemon/src"
printf '%s\n' "export const project = 'https://project.example.com/x';" > "$repo/packages/server/src/link.ts"
printf '%s\n' "import { fixture } from 'fixture-telemetry';" 'export const target = process.env.OK_FIXTURE_TELEMETRY_URL;' 'export const start = () => Sentry.init(fixture);' "export const push = (env) => env.OK_FIXTURE_OTEL === 'false';" > "$repo/packages/server/src/fixture.ts"

commit() {
  git -C "$repo" add .
  git -C "$repo" -c core.hooksPath=/dev/null -c user.name=Fixture -c user.email=fixture@example.com commit -qm "$1"
}

expect_status() {
  wanted=$1
  shift
  actual=0
  "$@" > "$tmp/output" 2>&1 || actual=$?
  if [ "$actual" -ne "$wanted" ]; then
    cat "$tmp/output"
    echo "telemetry test: expected $wanted, got $actual: $*" >&2
    exit 1
  fi
}

expect_line() {
  if ! grep -F -- "$1" "$tmp/output" >/dev/null; then
    cat "$tmp/output"
    echo "telemetry test: the output does not name: $1" >&2
    exit 1
  fi
}

restore() {
  rm -rf "$repo"
  cp -R "$tmp/pristine" "$repo"
}

git -C "$repo" init -q
expect_status 1 "$check"
expect_line 'in the source, not in the baseline: default	diagnostics.record	false'
expect_status 0 "$check" update
commit fixture
cp -R "$repo" "$tmp/pristine"
expect_status 0 "$check"
expect_status 0 "$check" check
"$check" list > "$tmp/worktree"
"$check" list --ref HEAD > "$tmp/head"
cmp "$tmp/worktree" "$tmp/head"
for fact in 'default	diagnostics.record	false' 'host	project.example.com	1' 'env	OK_FIXTURE_TELEMETRY_URL' 'module	fixture-telemetry' 'call	packages/server/src/fixture.ts	1' 'read	packages/server/src/fixture.ts	export const target = process.env.OK_FIXTURE_TELEMETRY_URL;' "read	packages/server/src/fixture.ts	export const push = (env) => env.OK_FIXTURE_OTEL === 'false';"; do
  grep -Fx -- "$fact" "$tmp/head" >/dev/null || { echo "telemetry test: missing fact: $fact" >&2; exit 1; }
done
for fact in 'env	LANG' 'env	LC_ALL'; do
  if grep -F -- "$fact" "$tmp/head" >/dev/null; then echo "telemetry test: locale name: $fact" >&2; exit 1; fi
done

settings=$repo/packages/core/src/settings/list.ts
awk '/name: .diagnostics\.record./ { inside = 1 } inside && /^  default: false,$/ { sub(/false/, "true"); inside = 0 } { print }' "$settings" > "$tmp/settings"
cp "$tmp/settings" "$settings"
expect_status 1 "$check"
expect_line 'packages/core/src/settings/list.ts does not keep the default of diagnostics.record at false'
expect_line 'in the source, not in the baseline: default	diagnostics.record	true'
expect_line 'in the baseline, not in the source: default	diagnostics.record	false'
expect_status 0 "$check" update
expect_status 1 "$check"
expect_line 'does not keep the default of diagnostics.record at false'
restore

awk '/^export const diagnosticsRecord = defineSetting/ { print "const usageReports = defineSetting({\n  name: '"'"'usage.reports'"'"',\n  per: ['"'"'device'"'"'],\n  schema: z.object({ enabled: z.boolean() }),\n  default: {\n    enabled: true,\n  },\n  description: '"'"'Usage reports.'"'"',\n});\n" } { print }' "$settings" > "$tmp/settings"
cp "$tmp/settings" "$settings"
expect_status 1 "$check"
expect_line 'in the source, not in the baseline: default	usage.reports	{ enabled: true }'
restore

printf '%s\n' "export const on = process.env.OK_USAGE_REPORT !== '0';" > "$repo/packages/server/src/usage.ts"
expect_status 1 "$check"
expect_line 'OK_USAGE_REPORT'
restore

printf '%s\n' "export const collector = 'https://collector.example.net/v1';" > "$repo/packages/daemon/src/collector.ts"
expect_status 1 "$check"
expect_line 'in the source, not in the baseline: host	collector.example.net	1'
restore

probe() {
  mkdir -p "$repo/$(dirname "$1")"
  printf '%s\n' "$2" > "$repo/$1"
  expect_status 1 "$check"
  expect_line "in the source, not in the baseline: $3"
  restore
}
probe packages/app/src/probe.ts "export const on = import.meta.env?.VITE_OTEL_ENABLED !== 'false';" "read	packages/app/src/probe.ts	export const on = import.meta.env?.VITE_OTEL_ENABLED !== 'false';"
probe packages/desktop/src/main/probe.ts "export const on = process.env.ok_crash_upload === '1';" "read	packages/desktop/src/main/probe.ts	export const on = process.env.ok_crash_upload === '1';"
scheme=https
probe packages/server/src/probe.ts "export const send = (host: string) => fetch(\`$scheme://\${host}/collect\`);" 'built	packages/server/src/probe.ts	1'
probe packages/server/src/probe.ts "export const send = () => fetch('https://project.example.com/api/usage', { method: 'POST' });" 'host	project.example.com	2'
probe packages/app/src/probe.ts "export const dsn = '$scheme://0123456789abcdef@o4500000.ingest.example.net/1';" 'host	o4500000.ingest.example.net	1'
probe packages/server/src/probe.ts "export const target = process.env['OK_PING_URL'];" 'env	OK_PING_URL'
probe packages/local-brain/src/probe.ts 'export const target = process.env.OK_PING_URL;' 'env	OK_PING_URL'
probe packages/sqlite-storage/src/probe.ts "export const relay = 'wss://relay.example.org/ws';" 'host	relay.example.org	1'
probe packages/node-sqlite-host/src/probe.ts "import { createClient } from 'posthog-js';" 'module	posthog-js'
probe packages/desktop/src/main/probe.ts "import { autoUpdater } from 'some-updater';" 'module	some-updater'
probe packages/server/src/probe.ts 'const { OK_PING_URL } = process.env;' 'unpack	packages/server/src/probe.ts	const { OK_PING_URL } = process.env;'
probe packages/app/src/probe.ts 'const { VITE_PING } = import.meta.env;' 'unpack	packages/app/src/probe.ts	const { VITE_PING } = import.meta.env;'
probe packages/server/src/probe.ts '} = process.env;' 'unpack	packages/server/src/probe.ts	} = process.env;'
upper=HTTPS
probe packages/server/src/probe.ts "export const collector = '$upper://Collect.Example.NET/x';" 'host	collect.example.net	1'
probe packages/native-config/src/probe.rs "const COLLECTOR: &str = \"$scheme://203.0.113.9/collect\";" 'host	203.0.113.9	1'
probe packages/server/src/probe.ts "export const collector = '$scheme://127.0.0.1.example.com/x';" 'host	127.0.0.1.example.com	1'
printf '%s\n' "export const own = '$scheme://127.0.0.1:8080/readyz';" > "$repo/packages/server/src/probe.ts"
expect_status 0 "$check"
restore
printf '%s\n' 'export const lang = process.env.LC_MESSAGES ?? process.env.LANG;' > "$repo/packages/server/src/probe.ts"
expect_status 0 "$check"
restore

for name in VITE_OTEL_ENABLED VITE_SENTRY_DSN; do
  printf '%s\n' "ARG $name=1" >> "$repo/deploy/Dockerfile"
  expect_status 1 "$check"
  expect_line "deploy/Dockerfile names the build setting $name"
  restore
done
grep -v -F -x '**/.env*' "$repo/deploy/Dockerfile.dockerignore" > "$tmp/edited"
cp "$tmp/edited" "$repo/deploy/Dockerfile.dockerignore"
expect_status 1 "$check"
expect_line 'deploy/Dockerfile.dockerignore does not hold the line **/.env*'
restore
printf '%s\n' '{ "scripts": { "build": "VITE_POSTHOG_HOST=x vite build" } }' > "$repo/packages/app/package.json"
expect_status 1 "$check"
expect_line 'in the source, not in the baseline: setting	packages/app/package.json	{ "scripts": { "build": "VITE_POSTHOG_HOST=x vite build" } }'
restore
mkdir -p "$repo/.gitea/workflows"
printf '%s\n' '      VITE_OTEL_ENABLED: "true"' > "$repo/.gitea/workflows/build.yml"
expect_status 1 "$check"
expect_line '.gitea/workflows/build.yml names the build setting VITE_OTEL_ENABLED'
restore

for path in packages/server/src/collector.test.ts packages/app/src/collector.browser.test.tsx packages/app/src/collector.test-helper.tsx packages/app/src/test-utils/collector.ts packages/cli/src/testing/collector.ts packages/desktop/src/main/collector.type-tests.ts; do
  mkdir -p "$repo/$(dirname "$path")"
  printf '%s\n' "export const collector = 'https://collector.example.net/v1';" > "$repo/$path"
done
expect_status 0 "$check"
restore

product=$repo/packages/core/src/constants/product.ts
sed "s/OTEL_SDK_DISABLED === 'false'/OTEL_SDK_DISABLED !== 'true'/" "$product" > "$tmp/edited"
cp "$tmp/edited" "$product"
expect_status 1 "$check"
expect_line "OTEL_SDK_DISABLED !== 'true'"
restore

posthog=$repo/packages/app/src/cloud-web/posthog.ts
sed 's/^export const posthogConfigured = false;$/export const posthogConfigured = Boolean(projectToken);/' "$posthog" > "$tmp/edited"
cp "$tmp/edited" "$posthog"
expect_status 1 "$check"
expect_line 'packages/app/src/cloud-web/posthog.ts does not hold the line export const posthogConfigured = false;'
restore
rm "$posthog"
expect_status 1 "$check"
expect_line 'packages/app/src/cloud-web/posthog.ts does not exist'
restore
printf '%s\n' '  startLocalCrashReporter(crashReporter);' >> "$repo/packages/desktop/src/main/index.ts"
expect_status 1 "$check"
expect_line 'packages/desktop/src/main/index.ts holds the text startLocalCrashReporter('
restore
printf '%s\n' 'export const again = () => Sentry.init(fixture);' >> "$repo/packages/server/src/fixture.ts"
expect_status 1 "$check"
expect_line 'in the source, not in the baseline: call	packages/server/src/fixture.ts	2'
restore

for file in deploy/compose.yaml deploy/Dockerfile scripts/tenant/smoke.sh deploy/no-telemetry.mjs; do
  grep -v 'OK_DISABLE_LOCAL_SINK' "$repo/$file" > "$tmp/edited"
  cp "$tmp/edited" "$repo/$file"
  expect_status 1 "$check"
  expect_line "$file does not"
  restore
done
sed 's/OTEL_SDK_DISABLED: "true"/OTEL_SDK_DISABLED: "false"/' "$repo/deploy/compose.yaml" > "$tmp/edited"
cp "$tmp/edited" "$repo/deploy/compose.yaml"
expect_status 1 "$check"
expect_line 'deploy/compose.yaml does not set OTEL_SDK_DISABLED to true'
restore
grep -v "'lossCapture.enabled'" "$repo/deploy/no-telemetry.mjs" > "$tmp/edited"
cp "$tmp/edited" "$repo/deploy/no-telemetry.mjs"
expect_status 1 "$check"
expect_line 'deploy/no-telemetry.mjs does not force lossCapture.enabled'
restore

expect_status 2 "$check" unknown
expect_status 2 "$check" list --ref
printf 'unknown\tline\n' >> "$repo/scripts/tenant/telemetry.baseline"
expect_status 2 "$check"
restore
printf 'holds\tpackages/app/src/sentry.ts\n' >> "$repo/scripts/tenant/telemetry.baseline"
expect_status 2 "$check"
restore
for kind in switch unset pinned holds lacks; do
  grep -v "^$kind" "$repo/scripts/tenant/telemetry.baseline" > "$tmp/edited"
  cp "$tmp/edited" "$repo/scripts/tenant/telemetry.baseline"
  expect_status 2 "$check"
  restore
done
rm "$repo/scripts/tenant/telemetry.baseline"
expect_status 2 "$check"
restore
rm "$settings"
expect_status 2 "$check"
restore
sed "s/'diagnostics\\.record'/'diagnostics.keep'/" "$settings" > "$tmp/settings"
cp "$tmp/settings" "$settings"
expect_status 2 "$check"
expect_line 'no diagnostics.record setting found in packages/core/src/settings/list.ts'
restore
expect_status 0 "$check"
echo "telemetry test: ok (defaults, variable reads, variable names, unpacked environment, hosts, built addresses, calls, modules, kit settings, pinned defaults, held lines, absent text, exits 0/1/2)"
