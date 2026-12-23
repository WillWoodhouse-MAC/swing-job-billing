// Lists the tables and column names in the Coda doc (names and types only, no row data)
// into coda-schema.txt, so the Red Folder can be pointed at the right columns.
// Run by .github/workflows/coda-schema.yml ("Run workflow" button). Uses the CODA_API_TOKEN secret.
import { writeFileSync } from 'node:fs';
const DOC_ID = process.env.CODA_DOC_ID || 'h16qsKYD7b';
const TOKEN = process.env.CODA_API_TOKEN;
const BASES = ['https://coda.io/apis/v1', 'https://docs.superhuman.com/apis/v1'];
let base = null;
async function api(path) {
  for (const b of (base ? [base] : BASES)) {
    const res = await fetch(b + path, { headers: { Authorization: 'Bearer ' + TOKEN } });
    if (res.ok) { base = b; return res.json(); }
    if (res.status === 401 || res.status === 403) throw new Error('Coda refused the token (' + res.status + ')');
  }
  throw new Error('Coda API failed for ' + path);
}
async function all(path) {
  let out = [], token = '';
  do {
    const page = await api(path + (path.includes('?') ? '&' : '?') + 'limit=200' + (token ? '&pageToken=' + encodeURIComponent(token) : ''));
    out = out.concat(page.items || []); token = page.nextPageToken || '';
  } while (token);
  return out;
}
const lines = ['Coda doc ' + DOC_ID + ' - tables and columns (no row data)', 'Listed ' + new Date().toISOString(), ''];
const pages = await all(`/docs/${DOC_ID}/pages`);
const pageName = Object.fromEntries(pages.map(p => [p.id, p.name]));
const tables = await all(`/docs/${DOC_ID}/tables?tableTypes=table,view`);
for (const t of tables) {
  const info = await api(`/docs/${DOC_ID}/tables/${encodeURIComponent(t.id)}`);
  const parent = info.parent && info.parent.id ? pageName[info.parent.id] || info.parent.name || '' : '';
  const source = info.parentTable ? ' | view of: ' + info.parentTable.name : '';
  lines.push(`## ${t.name}  [${t.tableType}, id ${t.id}, ${info.rowCount ?? '?'} rows, on page: ${parent}${source}]`);
  if (info.filter && info.filter.formula) lines.push('   filter: ' + info.filter.formula);
  const cols = await all(`/docs/${DOC_ID}/tables/${encodeURIComponent(t.id)}/columns`);
  for (const c of cols) {
    const f = c.format || {};
    lines.push(`   - ${c.name}  (${f.type || '?'}${f.table ? ' -> ' + f.table.name : ''}${c.calculated ? ', formula' : ''}${c.display ? ', display column' : ''})`);
  }
  lines.push('');
}
writeFileSync('coda-schema.txt', lines.join('\n') + '\n');
console.log(lines.join('\n'));
