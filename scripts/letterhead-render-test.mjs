// Letterhead image sizing test.
//
// IMPORTANT — history: this script went through two corrections before
// landing on the CSS actually applied at the three call sites
// (mobile/lib/docTemplate.ts, admin.html x2). Both corrections were driven
// by rendering real assets in Chromium rather than trusting theory, and
// both are recorded here so the reasoning isn't lost:
//
//  1. First theory (WRONG): `width:100%; max-height:Npx` with no explicit
//     height was thought to shrink the whole box (both width and height)
//     to preserve aspect ratio, so a tall/narrow upload would no longer
//     span the container width. Measured empirically, this did NOT
//     reproduce for a plain block-level <img> in a plain block container:
//     `width:100%` resolves against the containing block's width
//     independent of max-height; only the height gets clamped. That
//     "fix" (replacing max-height with a single fixed height:110px) did
//     not address the real problem.
//
//  2. Second theory (ALSO WRONG in effect, even though well-intentioned):
//     a single fixed `height:110px` was applied to make the box size
//     "consistent and predictable" across the three sites. But measured
//     against the practice's actual uploaded asset
//     (`C:\Users\wavho\OneDrive\Pictures\Screenshots 1\Kliniq\letterhead.png`,
//     872x317px, aspect ~2.75:1 — a normal landscape banner, NOT the
//     pathological portrait case), a *smaller* fixed height than the old
//     max-height ceiling (110 vs 150) made object-fit:contain scale the
//     image down MORE, so LESS of the container width is filled — a
//     measured regression from 68.8% fill (old max-height:150) to 50.4%
//     fill (fixed height:110). Root cause: for a fixed box height H and
//     an image of aspect ratio R=naturalW/naturalH in a box of width W,
//     the visible content fill fraction is min(1, H*R/W) — strictly
//     increasing in H. Any single fixed height is a compromise that
//     underfills most real (non-4:1) landscape images; there is no one
//     fixed height that is good for every aspect ratio.
//
// THE ACTUAL FIX applied at all three sites: `height:auto; max-height:200px`
// (with width:100%; object-fit:contain unchanged). With height:auto and a
// specified width, the browser computes the box height from the image's own
// aspect ratio (height = width * naturalHeight/naturalWidth), so
// object-fit:contain becomes a no-op (box ratio == image ratio) and the
// image fills 100% of the container width with zero letterboxing — UNLESS
// that computed height would exceed max-height:200px, in which case it's
// capped there (a safety net for pathological/portrait uploads, which will
// still letterbox — correctly, since forcing a portrait image to fill a
// wide banner box is not something CSS should paper over).
//
// This file verifies, using real Chromium renders (not just algebra):
//  Part A: the three real source files consistently use this CSS.
//  Part B: rendered behavior for (a) the practice's actual uploaded
//          letterhead.png, (b) a conforming wide banner (1600x400, per
//          existing upload guidance), and (c) a pathological portrait
//          upload (200x400) — confirming the fix meaningfully improves
//          fill for realistic assets while still safely containing
//          out-of-spec uploads.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

let failures = 0;
function check(label, pass, detail) {
  console.log(`${pass ? 'PASS' : 'FAIL'}: ${label}${detail ? ` (${detail})` : ''}`);
  if (!pass) failures++;
}

// ---------------------------------------------------------------------
// Part A — source consistency check: the three real call sites should all
// use height:auto with max-height:200(px) on the letterhead <img>, and
// none should use a single fixed height.
// ---------------------------------------------------------------------
console.log('=== PART A: source consistency across the three call sites ===\n');

const sites = [
  {
    file: path.join(repoRoot, 'mobile', 'lib', 'docTemplate.ts'),
    label: 'docTemplate.ts letterheadHeader()',
    pattern: /<img src="\$\{p\.letterhead\}"[^>]*style="([^"]*)"/,
  },
  {
    file: path.join(repoRoot, 'admin.html'),
    label: 'admin.html buildStatementHtml() header',
    pattern: /<img src="\$\{practice\.letterhead_data\}" style="([^"]*)"/,
  },
  {
    file: path.join(repoRoot, 'admin.html'),
    label: 'admin.html practice-settings preview',
    pattern: /<img src=\{practiceForm\.letterhead_data\} alt="letterhead" style=\{\{([^}]*)\}\}/,
  },
];

for (const site of sites) {
  const content = fs.readFileSync(site.file, 'utf8');
  const m = content.match(site.pattern);
  if (!m) {
    check(`${site.label}: found letterhead <img> style`, false, 'pattern not matched — file may have changed');
    continue;
  }
  const style = m[1];
  const hasAutoHeight = /height:\s*'?auto'?/.test(style);
  const hasMaxHeight200 = /max-?[Hh]eight:\s*200(px)?\b/.test(style);
  check(`${site.label}: height:auto + max-height:200(px)`, hasAutoHeight && hasMaxHeight200, style);
}

// ---------------------------------------------------------------------
// Part B — rendered behavior using real Chromium, measuring actual
// bounding boxes and naturalWidth/naturalHeight rather than assuming them.
// ---------------------------------------------------------------------
console.log('\n=== PART B: rendered fill for real asset + synthetic edge cases ===\n');

const CONTAINER_W = 600;
const MAX_H = 200;

const realPngPath = path.join(
  'C:\\Users\\wavho\\OneDrive\\Pictures\\Screenshots 1\\Kliniq',
  'letterhead.png'
);

function svgDataUri(w, h, color) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${color}"/></svg>`;
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

const STYLE = `width:100%;height:auto;max-height:${MAX_H}px;object-fit:contain;display:block;`;

function buildHtml({ realUri, portraitUri, bannerUri }) {
  const rows = [
    realUri && ['real', 'Practice\'s real uploaded letterhead.png (872x317, ~2.75:1)', realUri],
    ['portrait', 'Pathological portrait upload (200x400)', portraitUri],
    ['banner', 'Conforming wide banner, matches upload guidance (1600x400)', bannerUri],
  ].filter(Boolean);

  const body = rows
    .map(
      ([id, label, uri]) => `
    <div class="label">${label}</div>
    <div class="container"><img id="${id}" src="${uri}" style="${STYLE}"></div>`
    )
    .join('\n');

  return `<!DOCTYPE html><html><head><style>
    body{margin:0;padding:20px;font-family:sans-serif}
    .container{width:${CONTAINER_W}px;border:1px solid #ccc}
    .label{font-size:12px;margin:10px 0 4px;font-weight:bold}
  </style></head><body>${body}</body></html>`;
}

function findChromium() {
  const candidates = [
    process.env.PW_CHROMIUM,
    'C:\\Users\\wavho\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe',
    '/opt/pw-browsers/chromium',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      console.log(`Using chromium: ${candidate}`);
      return candidate;
    }
  }
  throw new Error('Could not find chromium executable');
}

async function measure(page, id) {
  const box = await page.locator(`#${id}`).boundingBox();
  const natural = await page.locator(`#${id}`).evaluate(el => ({ w: el.naturalWidth, h: el.naturalHeight }));
  const scale = Math.min(box.width / natural.w, box.height / natural.h);
  const contentWidth = natural.w * scale;
  const fillPct = (contentWidth / box.width) * 100;
  return { box, natural, contentWidth, fillPct };
}

async function test() {
  const hasRealAsset = fs.existsSync(realPngPath);
  if (!hasRealAsset) {
    console.log(`NOTE: real asset not found at ${realPngPath} — skipping that case, testing synthetic cases only.`);
  }

  const realUri = hasRealAsset
    ? `data:image/png;base64,${fs.readFileSync(realPngPath).toString('base64')}`
    : null;
  const portraitUri = svgDataUri(200, 400, '#0a4a5c');
  const bannerUri = svgDataUri(1600, 400, '#5c0a4a');

  const executablePath = findChromium();
  const browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage();

  try {
    await page.setContent(buildHtml({ realUri, portraitUri, bannerUri }));

    if (hasRealAsset) {
      const real = await measure(page, 'real');
      console.log(
        `Real letterhead.png: natural=${real.natural.w}x${real.natural.h} box=${real.box.width.toFixed(1)}x${real.box.height.toFixed(1)} ` +
        `fill=${real.fillPct.toFixed(1)}%`
      );
      // Known baselines, measured the same way, for comparison:
      //   old max-height:150px (pre-fix)      -> box 600x150, fill 68.8%
      //   fixed height:110px (interim/wrong)  -> box 600x110, fill 50.4%
      // The applied fix should clearly beat both.
      check(
        'real asset: fill improves substantially over both prior baselines (>85%)',
        real.fillPct > 85,
        `measured ${real.fillPct.toFixed(1)}% vs old-max-height 68.8% and interim-fixed-height 50.4%`
      );
      check(
        'real asset: box height is <= max-height ceiling (200px)',
        real.box.height <= MAX_H + 0.5,
        `measured ${real.box.height.toFixed(1)}px`
      );
    }

    const banner = await measure(page, 'banner');
    console.log(
      `Wide banner (1600x400): natural=${banner.natural.w}x${banner.natural.h} box=${banner.box.width.toFixed(1)}x${banner.box.height.toFixed(1)} ` +
      `fill=${banner.fillPct.toFixed(1)}%`
    );
    check(
      'conforming banner: fill is ~100% (box ratio matches image ratio, no clamping needed)',
      banner.fillPct > 99,
      `measured ${banner.fillPct.toFixed(1)}%`
    );
    check(
      'conforming banner: box height follows natural ratio, not clamped (< 200px ceiling)',
      banner.box.height < MAX_H,
      `measured ${banner.box.height.toFixed(1)}px (natural ratio would give ${(CONTAINER_W * banner.natural.h / banner.natural.w).toFixed(1)}px)`
    );

    const portrait = await measure(page, 'portrait');
    console.log(
      `Portrait (200x400): natural=${portrait.natural.w}x${portrait.natural.h} box=${portrait.box.width.toFixed(1)}x${portrait.box.height.toFixed(1)} ` +
      `fill=${portrait.fillPct.toFixed(1)}%`
    );
    check(
      'pathological portrait: still safely clamped to max-height:200px (not allowed to blow out the header)',
      Math.abs(portrait.box.height - MAX_H) <= 0.5,
      `measured ${portrait.box.height.toFixed(1)}px`
    );
    console.log(
      `NOTE: portrait fill (${portrait.fillPct.toFixed(1)}%) is intentionally low — a portrait image cannot fill ` +
      `a wide banner box via object-fit:contain without cropping. This is expected/correct behavior for an ` +
      `out-of-spec upload, not a defect. The practical mitigation remains the existing upload guidance ` +
      `recommending a wide banner (~1600x400px).`
    );

    console.log(`\n=== RESULT ===`);
    if (failures === 0) {
      console.log('PASS: all assertions passed');
      process.exit(0);
    } else {
      console.log(`FAIL: ${failures} assertion(s) failed`);
      process.exit(1);
    }
  } catch (e) {
    console.error('TEST ERROR:', e.message);
    process.exit(1);
  } finally {
    await browser.close();
  }
}

test();
