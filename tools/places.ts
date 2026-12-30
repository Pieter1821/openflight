/**
 * Makes src/world/towns.txt, the towns you can search for on the map, from GeoNames (CC BY 4.0).
 * Get https://download.geonames.org/export/dump/cities15000.zip, unpack it, then: node tools/places.ts <cities15000.txt>
 */
import { readFileSync, writeFileSync } from 'node:fs';

const SKIP = new Set(['PPLX', 'PPLH', 'PPLQ', 'PPLW']), rows = readFileSync(process.argv[2], 'utf8').split('\n').map((l) => l.split('\t')).filter((r) => r.length > 16 && !SKIP.has(r[7]) && Number(r[14]) >= 15000 && !r[1].includes('|'));
rows.sort((a, b) => Number(b[14]) - Number(a[14])); const out = rows.map((r) => [r[1], r[8], Number(r[4]).toFixed(3), Number(r[5]).toFixed(3), Math.max(0, Number(r[16]) || 0)].join('|')).join('\n');
writeFileSync(new URL('../src/world/towns.txt', import.meta.url), out); console.log(`${rows.length} towns, ${(out.length / 1e6).toFixed(2)} MB`);
