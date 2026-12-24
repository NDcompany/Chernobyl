#!/usr/bin/env node
// build-android.mjs — reproducible Android APK build (Expo prebuild + Gradle).
//
//   node scripts/build-android.mjs                 arm64-v8a + x86_64 release APK
//   node scripts/build-android.mjs --abi x86_64    one ABI (emulator testing)
//
// Needs Rust with the Android targets (scripts/build-link.mjs), JDK 17 (JAVA_HOME) and the Android SDK (ANDROID_HOME) with platform 36,
// build-tools 36, NDK 27.1 and a CMake >= 3.31: React Native object paths pass
// Windows' 260-character limit, and only the ninja shipped with CMake 3.31+
// is long-path aware (LongPathsEnabled must be 1 as well). The APK lands in
// release/ where scripts/package-release.mjs hashes it (not dist-android:
// expo export wipes that folder).
// It is signed with the debug keystore of Expo's template: installable, not a
// Play Store identity (same disclosure stance as ADR-007).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const mobile = join(root, 'apps', 'mobile');
const android = join(mobile, 'android');
const abiArg = process.argv.indexOf('--abi');
const abis = abiArg > 0 ? process.argv[abiArg + 1] : 'arm64-v8a,x86_64';

const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
if (!sdk || !existsSync(sdk)) fail('set ANDROID_HOME to the Android SDK');

// `--sign-only <apk>`: re-sign an already built APK with the release key and stop
const signOnly = process.argv.indexOf('--sign-only');
if (signOnly > 0) {
  signRelease(process.argv[signOnly + 1]);
  process.exit(0);
}
if (!process.env.JAVA_HOME) fail('set JAVA_HOME to a JDK 17');

const cmakeVersions = existsSync(join(sdk, 'cmake'))
  ? readdirSync(join(sdk, 'cmake')).filter((v) => /^\d+\.\d+/.test(v))
  : [];
const cmake = cmakeVersions
  .filter((v) => cmp(v, '3.31.0') >= 0)
  .sort(cmp)
  .pop();
if (!cmake) fail(`no CMake >= 3.31 under ${sdk}\\cmake — install it: sdkmanager "cmake;3.31.6"`);

// the app bundles the workspace packages from their compiled dist: build
// them first or the APK ships whatever stale dist is on disk
run('npm', ['run', 'build:e2e'], root);
// the way in from other networks (ADR-024), before prebuildInputs() hashes the modules
run('node', ['scripts/build-link.mjs', abis], root);
// Icons, splash and manifest are baked into the native project at prebuild
// time, so prebuild again whenever its inputs change (skipping it once shipped
// the old icon). Non-interactive prebuild recreates android/ from scratch,
// which throws away the native build cache, hence the input hash.
const stamp = join(android, '.prebuild-inputs');
const inputs = prebuildInputs();
if (!existsSync(android) || !existsSync(stamp) || readFileSync(stamp, 'utf8') !== inputs) {
  run('npx', ['expo', 'prebuild', '--platform', 'android', '--no-install'], mobile, { CI: '1' });
  writeFileSync(stamp, inputs);
}

const esc = (p) => p.replace(/\\/g, '\\\\').replace(/:/g, '\\:');
writeFileSync(
  join(android, 'local.properties'),
  `sdk.dir=${esc(sdk)}\ncmake.dir=${esc(join(sdk, 'cmake', cmake))}\n`,
);

// absolute: cmd.exe does not search the cwd when NoDefaultCurrentDirectoryInExePath is set
const gradlew = join(android, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
run(gradlew, ['assembleRelease', `-PreactNativeArchitectures=${abis}`, '--console=plain'], android, {
  NODE_ENV: 'production',
});

const apk = join(android, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
if (!existsSync(apk)) fail(`build finished but ${apk} is missing`);
const version = JSON.parse(readFileSync(join(mobile, 'app.json'), 'utf8')).expo.version;
const outDir = join(root, 'release');
mkdirSync(outDir, { recursive: true });
const out = join(outDir, `chernobyl-${version}-${abis.replace(/,/g, '+')}.apk`);
copyFileSync(apk, out);
if (process.env.CHB_KEYSTORE) signRelease(out);
else console.log('(debug-signed: set CHB_KEYSTORE to sign with your release key, see scripts/make-signing-key.ps1)');
console.log(`APK: ${out}`);

/** sha256 over everything prebuild reads: app.json, the assets it names and
 *  the local native modules' and config plugins' sources. */
function prebuildInputs() {
  const h = createHash('sha256');
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== 'build' && e.name !== '.gradle' && e.name !== 'node_modules') walk(p);
      } else {
        h.update(p.slice(mobile.length)).update(readFileSync(p));
      }
    }
  };
  h.update(readFileSync(join(mobile, 'app.json'))).update(readFileSync(join(mobile, 'package.json')));
  walk(join(mobile, 'assets'));
  walk(join(mobile, 'modules'));
  walk(join(mobile, 'plugins'));
  return h.digest('hex');
}
function run(cmd, args, cwd, env = {}) {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32', env: { ...process.env, ...env } });
  if (r.status !== 0) fail(`${cmd} ${args.join(' ')} exited ${r.status}`);
}
function cmp(a, b) {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  }
  return 0;
}
/**
 * Re-signs `apk` in place with the release key at CHB_KEYSTORE (made by
 * scripts/make-signing-key.ps1). apksigner reads the password from the .pass
 * file next to it, so the password never touches argv, env or this process.
 */
function signRelease(apk) {
  const ks = process.env.CHB_KEYSTORE;
  if (!ks || !existsSync(ks)) fail('set CHB_KEYSTORE to your release .jks (scripts/make-signing-key.ps1 makes one)');
  const passFile = ks.replace(/\.jks$/i, '.pass');
  if (!existsSync(passFile)) fail(`missing ${passFile} next to the keystore`);
  if (!apk || !existsSync(apk)) fail(`no APK at ${apk}`);
  const tools = readdirSync(join(sdk, 'build-tools')).filter((v) => existsSync(join(sdk, 'build-tools', v, 'apksigner.bat')) || existsSync(join(sdk, 'build-tools', v, 'apksigner')));
  if (!tools.length) fail('no apksigner in the Android SDK build-tools');
  const latest = tools.sort(cmp).pop();
  const apksigner = join(sdk, 'build-tools', latest, process.platform === 'win32' ? 'apksigner.bat' : 'apksigner');
  const signed = `${apk}.signed`;
  // Quotes only for cmd.exe (shell: true on Windows); with no shell, quotes would become part of the path.
  const q = (x) => (process.platform === 'win32' ? `"${x}"` : x);
  run(q(apksigner), ['sign', '--v4-signing-enabled', 'false', '--ks', q(ks), '--ks-pass', q(`file:${passFile}`), '--ks-key-alias', 'chernobyl', '--out', q(signed), q(apk)], root);
  renameSync(signed, apk);
  run(q(apksigner), ['verify', '--print-certs', q(apk)], root);
  console.log(`signed with the release key: ${apk}`);
}

function fail(msg) {
  console.error(`build-android: ${msg}`);
  process.exit(1);
}
