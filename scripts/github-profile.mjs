import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildReadme, escapeHtml, loadProfileData } from '../src/lib/github-profile.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const OUTPUT = join(ROOT, 'github-profile');
const THEMES = {
  light: { coral: '#f1453b', stroke: '#101116' },
  dark: { coral: '#ff6557', stroke: '#e5ecf6' },
};
const JPEG_PLACEHOLDER = '[JPEG]';
const JPEG_PAYLOAD = /(?<=href="data:image\/jpeg;base64,)[A-Za-z0-9+/]+={0,2}(?=")/;
const EM_DASH = String.fromCodePoint(0x2014);
const SOURCE_WIDTH = 1200;
const SOURCE_HEIGHT = 630;
const IMAGE_WIDTH = 832;

async function readText(path) {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

function checkPunctuation(text, file) {
  if (text?.includes(EM_DASH)) throw new Error(`${file} contains U+2014.`);
}

function staticAssetText({ copy, topics, links }) {
  const labels = {
    'h-projects': copy.projectsHeading,
    'h-writing': copy.writingHeading,
    'btn-projects': copy.projectsButton,
    'btn-writing': copy.writingButton,
    ...Object.fromEntries([...topics, ...links].map(({ asset, label }) => [asset, label])),
  };
  return {
    banner: { title: copy.greeting, desc: `${copy.greeting} ${copy.statement}` },
    ...Object.fromEntries(Object.entries(labels).map(([asset, label]) => [asset, { title: label, desc: label }])),
  };
}

const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function svgText(svg, tag) {
  return svg?.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`))?.[1]
    .replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, entity) => {
      if (entity.startsWith('#')) {
        const hex = entity[1].toLowerCase() === 'x';
        const codePoint = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
        return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : _;
      }
      return XML_ENTITIES[entity] ?? _;
    });
}

function checkStaticAsset(file, svg, text) {
  if (!text) throw new Error(`No static asset text defined for ${file}.`);
  for (const [tag, expected] of Object.entries(text)) {
    if (svgText(svg, tag) !== expected) {
      throw new Error(`${file} is ${svg === null ? 'missing' : `stale (<${tag}> should be ${JSON.stringify(expected)})`}. The outlined SVG must be re-rendered with a designer tool before merging.`);
    }
  }
}

function projectSvg(name, hash, imageHeight, crop, { coral, stroke }) {
  const text = escapeHtml(`${name} website`);
  const svgHeight = imageHeight + 16;
  const cropAttribute = crop ? ` data-crop-height="${crop.height}"` : '';
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="846" height="${svgHeight}" viewBox="0 0 846 ${svgHeight}" role="img" aria-labelledby="t d">`,
    `<title id="t">${text}</title>`,
    `<desc id="d">${text}</desc>`,
    `<rect x="12" y="14" width="${IMAGE_WIDTH}" height="${imageHeight}" fill="${coral}"/><image x="2" y="2" width="${IMAGE_WIDTH}" height="${imageHeight}" href="data:image/jpeg;base64,${JPEG_PLACEHOLDER}" preserveAspectRatio="xMidYMid slice" data-source-sha256="${hash}"${cropAttribute}/><rect x="1" y="1" width="834" height="${imageHeight + 2}" fill="none" stroke="${stroke}" stroke-width="2"/>`,
    '</svg>',
    '',
  ].join('\n');
}

async function projectJpeg(source, crop, imageHeight) {
  const { default: sharp } = await import('sharp');
  const image = sharp(source);
  const region = crop
    ? image.extract({ left: 0, top: 0, width: SOURCE_WIDTH, height: crop.height })
    : image.resize(SOURCE_WIDTH, SOURCE_HEIGHT, { fit: 'cover', position: 'centre' });
  const { data, info: { width, height, channels } } = await region.raw().toBuffer({ resolveWithObject: true });
  const jpeg = await sharp(data, { raw: { width, height, channels } })
    .resize(IMAGE_WIDTH * 2, imageHeight * 2, { fit: 'fill' }).jpeg({ quality: 80, mozjpeg: false }).toBuffer();
  return jpeg.toString('base64');
}

export async function syncProfile({ write = false, output = OUTPUT } = {}) {
  const data = await loadProfileData();
  const readme = buildReadme(data);
  const readmePath = join(output, 'README.md');
  const assets = join(output, 'assets');
  checkPunctuation(readme, 'Generated README.md');
  const currentReadme = await readText(readmePath);
  if (!write) {
    checkPunctuation(currentReadme, 'README.md');
    if (currentReadme !== readme) throw new Error('github-profile/README.md is missing or stale.');
  }

  const referenced = new Set(Array.from(readme.matchAll(/(?:src|srcset)="assets\/([^"]+\.svg)"/g), ([, file]) => file));
  if (!write) {
    const extra = (await readdir(assets)).filter((file) => !referenced.has(file));
    for (const file of extra) {
      checkPunctuation(file, 'Asset filename');
    }
    if (extra.length) throw new Error(`Unreferenced files in github-profile/assets: ${extra.sort().join(', ')}. Remove them or reference them in the README.`);
  }

  const staticText = staticAssetText(data);
  const projectFiles = new Set(data.projects.flatMap(({ readme: { asset } }) =>
    Object.keys(THEMES).map((theme) => `${asset}-${theme}.svg`)));
  for (const file of referenced) {
    if (projectFiles.has(file)) continue;
    const svg = await readText(join(assets, file));
    checkPunctuation(svg, file);
    checkStaticAsset(file, svg, staticText[file.replace(/-(light|dark)\.svg$/, '')]);
  }

  for (const { name, image, readme: { asset, crop, source: sourcePath } } of data.projects) {
    const cropHeight = crop ? crop.height : SOURCE_HEIGHT;
    if (!Number.isInteger(cropHeight) || cropHeight < 1 || cropHeight > SOURCE_HEIGHT) {
      throw new Error(`Invalid README crop height for ${name}. Expected an integer from 1 to ${SOURCE_HEIGHT}.`);
    }
    const imageHeight = Math.round(IMAGE_WIDTH * cropHeight / SOURCE_WIDTH);
    const source = await readFile(sourcePath ? join(ROOT, sourcePath) : join(ROOT, 'public', image));
    const hash = createHash('sha256').update(source).digest('hex');
    let jpeg;
    for (const [theme, palette] of Object.entries(THEMES)) {
      const file = `${asset}-${theme}.svg`;
      const path = join(assets, file);
      const expected = projectSvg(name, hash, imageHeight, crop, palette);
      checkPunctuation(expected, file);
      const svg = await readText(path);
      if (!write) checkPunctuation(svg, file);
      if (svg?.replace(JPEG_PAYLOAD, JPEG_PLACEHOLDER) === expected && JPEG_PAYLOAD.test(svg)) continue;
      if (!write) throw new Error(`${file} is missing or stale (source image hash or SVG markup).`);
      jpeg ??= await projectJpeg(source, crop, imageHeight);
      await writeFile(path, expected.replace(JPEG_PLACEHOLDER, jpeg));
    }
  }

  if (write && readme !== currentReadme) await writeFile(readmePath, readme);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && !['--check', '--write'].includes(args[0]))) {
    console.error('Usage: node scripts/github-profile.mjs [--check | --write]');
    process.exitCode = 2;
  } else {
    try {
      await syncProfile({ write: args[0] === '--write' });
      console.log(args[0] === '--write' ? 'GitHub profile README generated.' : 'GitHub profile README is up to date.');
    } catch (error) {
      console.error(`GitHub profile README: ${error.message}\nTo regenerate the README and project screenshots, run npm run github-profile.`);
      process.exitCode = 1;
    }
  }
}
