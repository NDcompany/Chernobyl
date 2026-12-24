#!/usr/bin/env node
// build-link.mjs — services/link-rs (ADR-024) as the phone's native library.
//
//   node scripts/build-link.mjs arm64-v8a,x86_64
//
// build-android.mjs runs this first. Needs the NDK and the Rust targets:
//   rustup target add aarch64-linux-android x86_64-linux-android
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TARGETS = { 'arm64-v8a': 'aarch64-linux-android', x86_64: 'x86_64-linux-android' };
const NDK = '27.1.12297006';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const crate = join(root, 'services', 'link-rs');
const win = process.platform === 'win32';
const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
if (!sdk) fail('set ANDROID_HOME to the Android SDK');
const host = win ? 'windows-x86_64' : process.platform === 'darwin' ? 'darwin-x86_64' : 'linux-x86_64';
const bin = join(sdk, 'ndk', NDK, 'toolchains', 'llvm', 'prebuilt', host, 'bin');

for (const abi of (process.argv[2] ?? 'arm64-v8a,x86_64').split(',')) {
  const target = TARGETS[abi];
  if (!target) fail(`no Rust target for ${abi}`);
  // Android 7 (API 24) is the oldest the app runs on
  const clang = join(bin, `${target}24-clang${win ? '.cmd' : ''}`);
  const snake = target.replace(/-/g, '_');
  const r = spawnSync('cargo', ['build', '--release', '--locked', '--lib', '--target', target], {
    cwd: crate,
    stdio: 'inherit',
    env: {
      ...process.env,
      // phones with 16 KB memory pages refuse a library aligned to 4 KB
      RUSTFLAGS: '-C link-arg=-Wl,-z,max-page-size=16384',
      [`CC_${snake}`]: clang,
      [`AR_${snake}`]: join(bin, `llvm-ar${win ? '.exe' : ''}`),
      [`CARGO_TARGET_${snake.toUpperCase()}_LINKER`]: clang,
    },
  });
  if (r.status !== 0) fail(`cargo exited ${r.status} for ${abi}`);
  const out = join(root, 'apps', 'mobile', 'modules', 'link', 'android', 'src', 'main', 'jniLibs', abi);
  mkdirSync(out, { recursive: true });
  copyFileSync(
    join(process.env.CARGO_TARGET_DIR ?? join(crate, 'target'), target, 'release', 'libchblink.so'),
    join(out, 'libchblink.so'),
  );
}

function fail(msg) {
  console.error(`build-link: ${msg}`);
  process.exit(1);
}
