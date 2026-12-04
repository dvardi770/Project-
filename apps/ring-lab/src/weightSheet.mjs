#!/usr/bin/env node
/**
 * The weight sheet: how much metal every piece the builders make takes, for setting the making
 * price. Builds each ring, wedding band and eternity band with the configurator's engine and
 * records its metal as a volume (mm³), so it reads as grams in any metal: grams = mm³ × density / 1000.
 *
 *   pnpm --filter @jewelry/ring-lab weights               # a summary in the terminal
 *   pnpm --filter @jewelry/ring-lab weights -- --json out.json
 *
 * Rings: every head on every band (1 ct round, US 6); every head by stone shape and carat (on the
 * classic band, US 6); every band by ring size (four-prong head, 1 ct round). Wedding bands: every
 * profile by width (EU 52). Eternity bands: every setting by stone size (round, all round, EU 52).
 * These are the engine's own models; see README (Weight) for how close they are to a casting.
 */
import { writeFileSync } from 'node:fs';
import { buildRing, CARATS, HEADS, SHANKS, DEFAULT_RING } from '../configurator/engine/ring.mjs';
import { buildBand, PROFILES } from '../configurator/engine/band.mjs';
import { buildEternity, ETERNITY_STYLES } from '../configurator/engine/eternity.mjs';
import { SHAPES } from '../configurator/engine/cuts.mjs';
import { METALS } from '../configurator/engine/materials.mjs';

const round = (v, d = 1) => Math.round(v * 10 ** d) / 10 ** d;
/** mm³ of a built piece's metal, from its grams in 14k white gold. */
const DENSITY = METALS.white.density['14k'];
const mm3 = (grams) => round((grams / DENSITY) * 1000);
const base = { headMetal: 'white', shankMetal: 'white', karat: '14k' };

export function weightSheet({ log = () => {} } = {}) {
  const heads = Object.keys(HEADS), shanks = Object.keys(SHANKS), shapes = Object.keys(SHAPES);
  const ring = (o) => buildRing({ ...DEFAULT_RING, ...base, ...o }).specs.metal;

  log('rings: every head on every band');
  const rings = [];
  for (const head of heads) {
    for (const shank of shanks) {
      const m = ring({ head, shank, shape: 'round', carat: 1, size: 6 });
      rings.push({ head, shank, volume: mm3(m.grams), head_: mm3(m.head.grams), band: mm3(m.shank.grams) });
    }
  }

  log('rings: every head by stone shape and carat');
  const heads_ = [];
  for (const head of heads) {
    for (const shape of shapes) {
      for (const carat of CARATS) {
        try {
          const m = ring({ head, shank: 'classic', shape, carat, size: 6 });
          heads_.push({ head, shape, carat, volume: mm3(m.grams), head_: mm3(m.head.grams) });
        } catch {
          // A shape this head does not hold.
        }
      }
    }
  }

  log('rings: every band by ring size');
  const sizes = [];
  for (const shank of shanks) {
    for (let size = 3; size <= 11; size++) {
      const m = ring({ head: 'four-prong', shank, shape: 'round', carat: 1, size });
      sizes.push({ shank, size, volume: mm3(m.grams), band: mm3(m.shank.grams) });
    }
  }

  log('wedding bands: every profile by width');
  const bands = [];
  for (const profile of Object.keys(PROFILES)) {
    for (let width = 2; width <= 8; width += 0.5) {
      const s = buildBand({ profile, width, size: 52, metal: 'white', karat: '14k' }).specs;
      bands.push({ profile, width, thickness: round(s.thickness, 2), volume: mm3(s.grams) });
    }
  }

  log('eternity bands: every setting by stone size');
  const eternity = [];
  for (const style of Object.keys(ETERNITY_STYLES)) {
    for (const stoneSize of [1.5, 2, 2.5, 3, 3.5, 4, 5]) {
      try {
        const s = buildEternity({ style, shape: 'round', stoneSize, size: 52, metal: 'white', karat: '14k' }).specs;
        eternity.push({ style, stoneSize, volume: mm3(s.grams), stones: s.stones.count, carats: round(s.stones.carats, 2), width: round(s.width, 2), thickness: round(s.thickness, 2) });
      } catch {
        // A size this setting does not take.
      }
    }
  }

  const labels = (list) => Object.fromEntries(Object.entries(list).map(([k, v]) => [k, v.label ?? k]));
  return {
    made: new Date().toISOString().slice(0, 10),
    densities: Object.fromEntries(Object.entries(METALS).map(([k, v]) => [k, v.density])),
    labels: { heads: labels(HEADS), shanks: labels(SHANKS), shapes: labels(SHAPES), profiles: labels(PROFILES), eternity: labels(ETERNITY_STYLES) },
    rings,
    heads: heads_,
    sizes,
    bands,
    eternity,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
  const t0 = Date.now();
  const sheet = weightSheet({ log: (s) => console.error(s) });
  if (out) writeFileSync(out, JSON.stringify(sheet));
  const g = (v) => ((v * DENSITY) / 1000).toFixed(2).padStart(6);
  console.log(`\nGrams in 14k white gold (×${(METALS.yellow.density['14k'] / DENSITY).toFixed(2)} for 14k yellow, ×${(METALS.white.density['18k'] / DENSITY).toFixed(2)} for 18k white, ×${(METALS.platinum.density.pt / DENSITY).toFixed(2)} for platinum)\n`);
  console.log('Rings, 1 ct round, US 6: lightest and heaviest band for each head');
  for (const head of Object.keys(HEADS)) {
    const list = sheet.rings.filter((r) => r.head === head).sort((a, b) => a.volume - b.volume);
    console.log(`  ${sheet.labels.heads[head].padEnd(19)} ${g(list[0].volume)} g (${sheet.labels.shanks[list[0].shank]}) to ${g(list.at(-1).volume)} g (${sheet.labels.shanks[list.at(-1).shank]})`);
  }
  console.log('\nWedding bands, EU 52: 2 / 4 / 6 / 8 mm wide');
  for (const profile of Object.keys(PROFILES)) {
    const at = (w) => g(sheet.bands.find((b) => b.profile === profile && b.width === w).volume);
    console.log(`  ${sheet.labels.profiles[profile].padEnd(19)} ${at(2)} ${at(4)} ${at(6)} ${at(8)} g`);
  }
  console.log('\nEternity bands, round, EU 52: 2 / 3 / 4 mm stones');
  for (const style of Object.keys(ETERNITY_STYLES)) {
    const at = (s) => {
      const e = sheet.eternity.find((x) => x.style === style && x.stoneSize === s);
      return e ? g(e.volume) : '     —';
    };
    console.log(`  ${sheet.labels.eternity[style].padEnd(19)} ${at(2)} ${at(3)} ${at(4)} g`);
  }
  console.error(`\n${sheet.rings.length + sheet.heads.length + sheet.sizes.length + sheet.bands.length + sheet.eternity.length} pieces built in ${((Date.now() - t0) / 1000).toFixed(0)} s${out ? `; written to ${out}` : ''}`);
}
