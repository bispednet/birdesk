// SPDX-License-Identifier: MIT
// Maintenance tool only. Windows and Linux builds use the checked-in assets.
'use strict';
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {Resvg} = require('../runtime/toolchains/birdesk-icons/node_modules/@resvg/resvg-js');

const root = path.dirname(__dirname);
const check = process.argv[2] === '--check';
assert(process.argv.length === (check ? 3 : 2), 'Usage: node branding/export-icons.cjs [--check]');
const read = file => fs.readFileSync(path.join(root, file));
function emit(file, data) {
  const dst = path.join(root, file);
  if (check) assert(read(file).equals(Buffer.from(data)), 'Outdated icon asset: ' + file);
  else fs.writeFileSync(dst, data);
}

// Each PNG is rendered at its target size, including Windows 125%, 150% and 175%.
function windowsIcon(images) {
  const sizes = [16, 20, 24, 28, 32, 40, 48, 64, 96, 128, 192, 256];
  const header = Buffer.alloc(6 + sizes.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  for (const [i, size] of sizes.entries()) {
    const entry = 6 + i * 16;
    header[entry] = header[entry + 1] = size === 256 ? 0 : size;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(images(size).length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += images(size).length;
  }
  return Buffer.concat([header, ...sizes.map(images)]);
}

const manifest = JSON.parse(read('branding/manifest.json'));
const symbol = read('branding/bisped-symbol.svg').toString().match(/<path[^>]+\/>/)[0];
function exportApp(name) {
  const file = name + '-icon.svg';
  const svg = read('branding/' + file);
  assert(svg.includes(symbol), 'The original BISP&D symbol must remain unchanged');
  manifest.assets[file] = createHash('sha256').update(svg).digest('hex');
  const cache = new Map();
  function png(size) {
    if (!cache.has(size)) {
      const image = new Resvg(svg, {fitTo: {mode: 'width', value: size}}).render();
      assert(image.width === size && image.height === size);
      cache.set(size, image.asPng());
    }
    return cache.get(size);
  }
  const ico = windowsIcon(png);
  emit('branding/' + name + '.ico', ico);
  emit('smartassist/workspace/assets/' + file, svg);
  return {svg, ico, png};
}

const birdesk = exportApp('birdesk');
const assist = exportApp('smartassist');
assert(!birdesk.ico.equals(assist.ico));
emit('branding/manifest.json', JSON.stringify(manifest, null, 2) + '\n');
emit('smartassist/workspace/assets/smartassist-icon-192.png', assist.png(192));
for (const size of [16, 24, 32, 48, 64, 128, 192, 256, 512]) {
  emit(`branding/birdesk-icon-${size}.png`, birdesk.png(size));
}
for (const dir of ['public', 'dist']) {
  const target = 'smartassist/portal/' + dir + '/brand/birdesk-icon';
  emit(target + '.svg', birdesk.svg);
  emit(target + '-192.png', birdesk.png(192));
  emit(target + '-512.png', birdesk.png(512));
}
emit('distribution/bisped-downloads/public/assets/birdesk-icon.svg', birdesk.svg);
for (const file of ['res/icon.ico', 'res/tray-icon.ico', 'flutter/windows/runner/resources/app_icon.ico']) {
  emit('clients/native/' + file, birdesk.ico);
}
emit('clients/native/res/scalable.svg', birdesk.svg);
emit('clients/native/flutter/assets/icon.svg', birdesk.svg);
emit('clients/native/flutter/assets/icon.png', birdesk.png(512));
for (const [file, size] of Object.entries({'32x32':32, '64x64':64, '128x128':128, '128x128@2x':256, icon:512})) {
  emit('clients/native/res/' + file + '.png', birdesk.png(size));
}
console.log(check ? 'Application icons verified.' : 'Application icons exported.');
