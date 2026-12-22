// Copies the "Sage Material List" table from Coda (Superhuman Docs) into materials.json.
// Run by .github/workflows/sync-materials.yml. Needs the secret CODA_API_TOKEN (read-only).
import { writeFileSync, readFileSync, existsSync } from 'node:fs';

const DOC_ID = process.env.CODA_DOC_ID || 'h16qsKYD7b';               // from the doc link: ..._dh16qsKYD7b
const TABLE = process.env.CODA_TABLE || 'Sage Material List';          // table name (or its id)
const TABLE_ID_HINT = 'uEpEsoZ';                                       // from the link: #_luEpEsoZ
const COLS = { part: 'Part number', name: 'Display Name', unit: 'Unit', cc: 'Cost code', pc: 'Part class' };
const BASES = [process.env.CODA_API_BASE, 'https://coda.io/apis/v1', 'https://docs.superhuman.com/apis/v1'].filter(Boolean);
const TOKEN = process.env.CODA_API_TOKEN;
if (!TOKEN) { console.error('CODA_API_TOKEN secret is missing.'); process.exit(1); }

let base = null;
async function api(path) {
  const tries = base ? [base] : BASES;
  let last;
  for (const b of tries) {
    const res = await fetch(b + path, { headers: { Authorization: 'Bearer ' + TOKEN } });
    if (res.ok) { base = b; return res.json(); }
    last = res.status + ' ' + (await res.text()).slice(0, 200);
    if (res.status === 401 || res.status === 403) break;     // wrong token: don't try other hosts
  }
  throw new Error('Coda API ' + path + ' failed: ' + last);
}

const tables = await api(`/docs/${DOC_ID}/tables?limit=200`);
const table = (tables.items || []).find(t => t.name === TABLE || t.id === TABLE)
  || (tables.items || []).find(t => t.id.endsWith(TABLE_ID_HINT));
if (!table) throw new Error('Could not find the table "' + TABLE + '". Tables in the doc: ' + (tables.items || []).map(t => t.name).join(', '));

const items = [];
let pageToken = '';
do {
  const q = `useColumnNames=true&valueFormat=simple&limit=500${pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''}`;
  const page = await api(`/docs/${DOC_ID}/tables/${encodeURIComponent(table.id)}/rows?${q}`);
  for (const r of page.items || []) {
    const v = r.values || {};
    const name = String(v[COLS.name] ?? '').trim();
    if (!name) continue;
    items.push({ part: String(v[COLS.part] ?? '').trim(), name, unit: String(v[COLS.unit] ?? '').trim(), cc: String(v[COLS.cc] ?? '').trim(), pc: String(v[COLS.pc] ?? '').trim() });
  }
  pageToken = page.nextPageToken || '';
} while (pageToken);

if (items.length < 5) throw new Error('Only ' + items.length + ' rows came back; keeping the old list.');
items.sort((a, b) => a.name.localeCompare(b.name) || a.unit.localeCompare(b.unit));

const next = { source: 'Coda: ' + table.name, count: items.length, items };
const old = existsSync('materials.json') ? JSON.parse(readFileSync('materials.json', 'utf8')) : null;
if (old && JSON.stringify(old.items) === JSON.stringify(items)) { console.log('No changes (' + items.length + ' materials).'); process.exit(0); }
next.updated = new Date().toISOString();
writeFileSync('materials.json', JSON.stringify(next, null, 1) + '\n');
console.log('Wrote ' + items.length + ' materials from ' + table.name + ' via ' + base);
