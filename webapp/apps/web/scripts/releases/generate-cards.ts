// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The release pictures: each of the brothers' poses a release can wear
// (@clemii/release-notes releaseImages), standing on clemii's globe gradient.
// Writes public/media/releases/<image>.webp for the website and <image>.jpg for
// link previews and Discord, 1200x630 each. Commit the results; run again after
// changing the figures or this design:
//
//   bun scripts/releases/generate-cards.ts [folder of brothers PNGs]
//
// Without a folder it photographs the brothers first (scripts/generate-community-art.ts),
// which needs the development server's generated files: run `bun run blog:generate`
// and `bun run i18n:compile` once in a fresh checkout.
import { releaseImages } from "@clemii/release-notes";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import sharp from "sharp";

export const cardWidth = 1200;
export const cardHeight = 630;
/** The heading art's width; its height follows the pose. */
export const brothersWidth = 760;
const output = resolve(import.meta.dir, "../../public/media/releases");

/** The logo's globe gradient, its sheen, a warm glow from the big brother's colours and the orbit of the logo's ribbons. */
const background = `<svg xmlns="http://www.w3.org/2000/svg" width="${cardWidth}" height="${cardHeight}">
<defs>
<linearGradient id="globe" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#b874ff"/><stop offset=".45" stop-color="#6a4afd"/><stop offset="1" stop-color="#1f3bdc"/></linearGradient>
<radialGradient id="sheen" cx=".2" cy=".1" r=".75"><stop offset="0" stop-color="#fff" stop-opacity=".26"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
<radialGradient id="glow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#ffb46a" stop-opacity=".34"/><stop offset=".55" stop-color="#ff7ac8" stop-opacity=".12"/><stop offset="1" stop-color="#ff7ac8" stop-opacity="0"/></radialGradient>
<radialGradient id="ground" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#170b63" stop-opacity=".42"/><stop offset="1" stop-color="#170b63" stop-opacity="0"/></radialGradient>
</defs>
<rect width="100%" height="100%" fill="url(#globe)"/>
<rect width="100%" height="100%" fill="url(#sheen)"/>
<ellipse cx="600" cy="330" rx="430" ry="290" fill="url(#glow)"/>
<ellipse cx="600" cy="315" rx="720" ry="210" fill="none" stroke="#fff" stroke-opacity=".16" stroke-width="2" transform="rotate(-12 600 315)"/>
<ellipse cx="600" cy="315" rx="600" ry="330" fill="none" stroke="#fff" stroke-opacity=".08" stroke-width="2" transform="rotate(19 600 315)"/>
<ellipse cx="600" cy="586" rx="240" ry="22" fill="url(#ground)"/>
</svg>`;

async function photographBrothers() {
  const folder = await mkdtemp(join(tmpdir(), "clemii-brothers-"));
  const run = Bun.spawnSync(["bun", "scripts/generate-community-art.ts", folder], { cwd: resolve(import.meta.dir, "../.."), stdout: "inherit", stderr: "inherit" });
  if (run.exitCode !== 0) throw new Error("Photographing the brothers failed");
  return folder;
}

const art = process.argv[2] ?? await photographBrothers();
await mkdir(output, { recursive: true });
const figureHeight = 520, groundGap = 40;
for (const image of releaseImages) {
  const trimmed = await sharp(join(art, `${image}.png`)).trim().toBuffer();
  const figure = await sharp(trimmed).resize({ height: figureHeight }).toBuffer({ resolveWithObject: true });
  if (figure.info.width > cardWidth - 80) throw new Error(`${image} is too wide for the card`);
  const card = sharp(Buffer.from(background)).composite([{
    input: figure.data,
    left: Math.round((cardWidth - figure.info.width) / 2),
    top: cardHeight - groundGap - figureHeight,
  }]);
  await card.clone().webp({ quality: 80, effort: 6 }).toFile(join(output, `${image}.webp`));
  await card.clone().jpeg({ quality: 84, mozjpeg: true }).toFile(join(output, `${image}.jpg`));
  console.info(`Wrote ${image}`);
}
// The release notes' heading art: both brothers on a clear background.
await sharp(await sharp(join(art, "duo.png")).trim().toBuffer())
  .resize({ width: brothersWidth })
  .webp({ quality: 82, alphaQuality: 90, effort: 6 })
  .toFile(join(output, "brothers.webp"));
console.info("Wrote brothers");
