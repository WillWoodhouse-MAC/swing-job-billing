// Lists the tables, column names, page controls and buttons in every Coda doc the token can see
// (names and types only, no row data) into coda-schema.txt, so the Red Folder can be pointed at them.
// Run by .github/workflows/coda-schema.yml ("Run workflow" button). Uses the CODA_API_TOKEN secret.
import { writeFileSync } from 'node:fs';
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
const lines = ['Coda docs - tables, columns, controls and buttons (no row data)', 'Listed ' + new Date().toISOString(), ''];
const docs = await all('/docs?isOwner=false');
const docList = docs.length ? docs : [{ id: 'h16qsKYD7b', name: 'MWA Material Management' }];
for (const doc of docList) {
  const DOC_ID = doc.id;
  lines.push('# DOC ' + doc.name + '  (id ' + DOC_ID + ')', '');
  try {
    const pages = await all(`/docs/${DOC_ID}/pages`);
    const pageName = Object.fromEntries(pages.map(p => [p.id, p.name]));
    lines.push('Pages: ' + pages.map(p => p.name).join(' | '), '');
    try {
      const controls = await all(`/docs/${DOC_ID}/controls`);
      for (const c of controls) {
        const info = await api(`/docs/${DOC_ID}/controls/${encodeURIComponent(c.id)}`).catch(() => c);
        lines.push(`CONTROL ${c.name}  [${info.controlType || c.controlType || '?'}, id ${c.id}, on page: ${info.parent ? pageName[info.parent.id] || info.parent.name : ''}]`);
      }
      lines.push('');
    } catch (e) { lines.push('(controls not listed: ' + e.message + ')', ''); }
    const tables = await all(`/docs/${DOC_ID}/tables?tableTypes=table,view`);
    for (const t of tables) {
      const info = await api(`/docs/${DOC_ID}/tables/${encodeURIComponent(t.id)}`);
      const parent = info.parent && info.parent.id ? pageName[info.parent.id] || info.parent.name || '' : '';
      const source = info.parentTable ? ' | view of: ' + info.parentTable.name : '';
      lines.push(`## ${t.name}  [${t.tableType}, id ${t.id}, ${info.rowCount ?? '?'} rows, on page: ${parent}${source}]`);
      const cols = await all(`/docs/${DOC_ID}/tables/${encodeURIComponent(t.id)}/columns`);
      for (const c of cols) {
        const f = c.format || {};
        lines.push(`   - ${c.name}  (${f.type || '?'}${f.table ? ' -> ' + f.table.name : ''}${c.calculated ? ', formula' : ''}${c.display ? ', display column' : ''})`);
      }
      lines.push('');
    }
  } catch (e) { lines.push('(could not read this doc: ' + e.message + ')', ''); }
}
writeFileSync('coda-schema.txt', lines.join('\n') + '\n');
console.log(lines.join('\n'));
