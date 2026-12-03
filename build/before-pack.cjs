// electron-builder beforePack hook: put the right native binary in place for the CPU being packaged.
//
// node-datachannel (WebRTC, loaded by WebTorrent) ships a single build/Release/*.node for whatever machine
// ran `npm ci`. When one runner builds both CPU types (macOS arm64 runner → x64 + arm64; Windows x64
// runner → x64 + arm64), the other build would get the wrong-architecture binary and BitTorrent would
// fail to load. prebuild-install fetches the matching N-API prebuild just before each arch is packed.
// (utp-native and bufferutil ship prebuilds for every CPU already.)
//
// The old binary is deleted first: on CI electron-builder hard-links files into the packed app, and
// prebuild-install overwrites in place, so without this the next arch's binary would leak into the
// previous (already packed, still being zipped) app.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ARCH = { 0: 'ia32', 1: 'x64', 2: 'armv7l', 3: 'arm64', 4: 'universal' };

exports.default = async function beforePack(context) {
  const arch = ARCH[context.arch];
  const platform = context.electronPlatformName; // darwin | win32 | linux
  const dir = path.join(__dirname, '..', 'node_modules', 'node-datachannel');
  const bin = require.resolve('prebuild-install/bin.js', { paths: [dir] });
  console.log(`  • node-datachannel: fetching ${platform}-${arch} prebuild`);
  fs.rmSync(path.join(dir, 'build', 'Release'), { recursive: true, force: true });
  execFileSync(process.execPath, [bin, '-r', 'napi', '--arch', arch, '--platform', platform], { cwd: dir, stdio: 'inherit' });
};
