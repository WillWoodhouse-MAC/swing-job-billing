// Swing Job Billing – relay (Cloudflare Worker)
//  1. Fetches a contract PDF from a Trello card for the billing sheet (Trello doesn't let
//     web pages download attachments directly).
//  3. Reads a job's Sage hours from Coda (Crew Work Log in the "Estimated vs Actual Hours"
//     doc). Read only: it never writes to Coda or presses a button.
//  4. Reads the materials crews entered for a job (Materials Used Report in "MWA Material
//     Management"), added up by material and unit. Read only.
//  2. Saves the Red Folder PDF into the job's "Approved Contracts" folder in Google Drive,
//     replacing the previous copy so there is only ever one.
// Every request must carry the person's own Trello sign-in; Drive saving also checks that
// they belong to the Midwest Arbor Trello workspace. Nothing is stored here.
//
// Settings (Cloudflare → this Worker → Settings → Variables and Secrets):
//   CODA_API_TOKEN                                                 (secret; for Sage hours)
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN   (secrets; Drive saving, on hold)
const ALLOWED_ORIGIN = 'https://willwoodhouse-mac.github.io';
const TRELLO_WORKSPACE_ID = '5878f647b867a6cb6409b377';   // Midwest Arbor Maintenance Department
const SHARED_DRIVE_ID = '0AILBnEa2A8gpUk9PVA';
const CUSTOMER_LIST_FOLDER_ID = '1ka29mL0XhpxjHuHANNgzigZbQsGGNzYp';
const FOLDER = 'application/vnd.google-apps.folder';
const HOURS_DOC = 'zdeBeGRHzE';             // Coda doc "Estimated vs Actual Hours"
const CREW_WORK_LOG = 'grid-ndl4XVC-Lm';    // its "Crew Work Log" table
const MATERIAL_DOC = 'h16qsKYD7b';         // Coda doc "MWA Material Management"
const MATERIALS_REPORT = 'grid-aJxdw8xedK'; // its "Materials Used Report" (crew timesheets, all time)
const CODA_HOSTS = ['https://coda.io/apis/v1', 'https://docs.superhuman.com/apis/v1'];

export default {
  async fetch(request, env) {
    const cors = {
      'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    };
    const json = (obj, status) => new Response(JSON.stringify(obj), { status: status || 200, headers: { ...cors, 'Content-Type': 'application/json' } });
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (request.method !== 'POST') return new Response('Swing Job Billing relay is running.' + (env.CODA_API_TOKEN ? ' Coda hours are set up.' : ' Coda hours are not set up yet.') + (env.GOOGLE_REFRESH_TOKEN ? ' Drive saving is set up.' : ' Drive saving is not set up.'), { headers: cors });

    let job;
    try { job = JSON.parse(await request.text()); } catch (e) { return new Response('bad request', { status: 400, headers: cors }); }
    if (job && job.action === 'hours') {
      try { return json(await sageHours(job, env)); }
      catch (e) { return json({ ok: false, error: String((e && e.message) || e) }, e && e.status ? e.status : 500); }
    }
    if (job && job.action === 'materials') {
      try { return json(await jobMaterials(job, env)); }
      catch (e) { return json({ ok: false, error: String((e && e.message) || e) }, e && e.status ? e.status : 500); }
    }
    if (job && job.action === 'drive') {
      try { return json(await saveToDrive(job, env)); }
      catch (e) { return json({ ok: false, error: String((e && e.message) || e) }, e && e.status ? e.status : 500); }
    }

    // ---- 1. contract download ----
    const { card, attachment, key, token } = job || {};
    const id = /^[0-9a-f]{24}$/;
    if (!id.test(card || '') || !id.test(attachment || '') || !key || !token) {
      return new Response('bad request', { status: 400, headers: cors });
    }
    const auth = { Authorization: `OAuth oauth_consumer_key="${key}", oauth_token="${token}"` };
    const meta = await fetch(`https://api.trello.com/1/cards/${card}/attachments/${attachment}?fields=url,fileName,mimeType`, { headers: auth });
    if (!meta.ok) return new Response('trello ' + meta.status, { status: meta.status, headers: cors });
    const att = await meta.json();
    if (!/^https:\/\/(api\.)?trello\.com\//.test(att.url || '')) return new Response('not a Trello file', { status: 400, headers: cors });
    const file = await fetch(att.url, { headers: auth });
    if (!file.ok) return new Response('download ' + file.status, { status: file.status, headers: cors });
    return new Response(file.body, { headers: { ...cors, 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store' } });
  },
};

function fail(msg, status) { const e = new Error(msg); e.status = status || 400; throw e; }

/* The caller must be a member of the Midwest Arbor workspace, and the card must be in it */
async function checkMember(key, token, card) {
  const me = await fetch(`https://api.trello.com/1/members/me?fields=id,idOrganizations&key=${encodeURIComponent(key)}&token=${encodeURIComponent(token)}`);
  if (!me.ok) fail('Trello did not accept the sign-in (' + me.status + ').', 401);
  const member = await me.json();
  if (!(member.idOrganizations || []).includes(TRELLO_WORKSPACE_ID)) fail('Only members of the Midwest Arbor Trello workspace can do this.', 403);
  const c = await fetch(`https://api.trello.com/1/cards/${card}?fields=idBoard&board=true&board_fields=idOrganization&key=${encodeURIComponent(key)}&token=${encodeURIComponent(token)}`);
  if (!c.ok) fail('Could not read the card (' + c.status + ').', 403);
  const cardInfo = await c.json();
  if (!cardInfo.board || cardInfo.board.idOrganization !== TRELLO_WORKSPACE_ID) fail('That card is not in the Midwest Arbor workspace.', 403);
}

/* ---------- 3. Sage hours for a job, from Coda's Crew Work Log (read only) ---------- */
async function sageHours(job, env) {
  const { key, token, card } = job;
  const jobNumber = String(job.jobNumber || '').trim();
  if (!key || !token || !/^[0-9a-f]{24}$/.test(card || '') || !/^\d{1,9}$/.test(jobNumber)) fail('bad request');
  if (!env.CODA_API_TOKEN) fail('Coda hours are not set up in the relay yet (CODA_API_TOKEN).', 501);
  await checkMember(key, token, card);

  const rows = await codaJobRows(env, HOURS_DOC, CREW_WORK_LOG, jobNumber);
  const n = v => { const x = parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return isNaN(x) ? 0 : x; };
  let jobH = 0, travel = 0, total = 0, count = 0, first = '', last = '';
  for (const v of rows) {
    if (String(v['Job Number']).replace(/[^0-9]/g, '') !== jobNumber) continue;
    const jh = n(v['Job Hours']), tt = n(v['Travel Time']);
    const tj = v['Total Job Time'] === '' || v['Total Job Time'] == null ? jh + tt : n(v['Total Job Time']);
    jobH += jh; travel += tt; total += tj; count++;
    const d = String(v['Date'] || '').slice(0, 10);
    if (d && (!first || d < first)) first = d;
    if (d && (!last || d > last)) last = d;
  }
  const r2 = x => Math.round(x * 100) / 100;
  return { ok: true, jobNumber, entries: count, jobHours: r2(jobH), travelTime: r2(travel), totalHours: r2(total), firstDate: first, lastDate: last };
}

/* All rows of a Coda table for one job number (simple values, column names as keys) */
async function codaJobRows(env, doc, table, jobNumber) {
  const rows = [];
  let next = `/docs/${doc}/tables/${table}/rows?useColumnNames=true&valueFormat=simple&limit=500&query=${encodeURIComponent('"Job Number":' + jobNumber)}`;
  let host = null;
  for (let page = 0; next && page < 40; page++) {
    const res = await codaGet(env, next, host);
    host = res.host;
    for (const r of res.data.items || []) rows.push(r.values || {});
    next = res.data.nextPageLink ? res.data.nextPageLink.replace(/^https:\/\/[^/]+\/apis\/v1/, '') : null;
  }
  return rows;
}

/* ---------- 4. Materials crews entered for a job, from the Materials Used Report (read only) ---------- */
async function jobMaterials(job, env) {
  const { key, token, card } = job;
  const jobNumber = String(job.jobNumber || '').trim();
  if (!key || !token || !/^[0-9a-f]{24}$/.test(card || '') || !/^\d{1,9}$/.test(jobNumber)) fail('bad request');
  if (!env.CODA_API_TOKEN) fail('Coda is not set up in the relay yet (CODA_API_TOKEN).', 501);
  await checkMember(key, token, card);
  const rows = await codaJobRows(env, MATERIAL_DOC, MATERIALS_REPORT, jobNumber);
  // the "… View" columns show an entry after any correction, so they are used when filled in
  const pick = (v, col) => { const a = v[col + ' View']; return a !== undefined && a !== null && a !== '' ? a : v[col]; };
  const byKey = new Map();
  let count = 0, first = '', last = '';
  for (const v of rows) {
    if (String(pick(v, 'Job Number')).replace(/[^0-9]/g, '') !== jobNumber) continue;
    const name = String(v['Material Name'] || '').trim();
    const unit = String(pick(v, 'Unit of Measure') || '').trim();
    const qty = parseFloat(String(pick(v, 'Quantity') == null ? '' : pick(v, 'Quantity')).replace(/[^0-9.\-]/g, ''));
    if (!name || isNaN(qty)) continue;
    count++;
    const k = name.toLowerCase() + '|' + unit.toLowerCase();
    const cur = byKey.get(k) || { name, unit, qty: 0 };
    cur.qty += qty; byKey.set(k, cur);
    const d = String(pick(v, 'Date') || '').slice(0, 10);
    if (d && (!first || d < first)) first = d;
    if (d && (!last || d > last)) last = d;
  }
  const materials = [...byKey.values()].map(m => ({ name: m.name, unit: m.unit, qty: Math.round(m.qty * 1000) / 1000 }));
  return { ok: true, jobNumber, entries: count, materials, firstDate: first, lastDate: last };
}

async function codaGet(env, path, host) {
  let lastErr = 'no response';
  for (const h of host ? [host] : CODA_HOSTS) {
    const res = await fetch(h + path, { headers: { Authorization: 'Bearer ' + env.CODA_API_TOKEN } });
    if (res.ok) return { host: h, data: await res.json() };
    lastErr = res.status + ' ' + (await res.text()).slice(0, 150);
    if (res.status === 401 || res.status === 403) break;
  }
  fail('Coda did not answer (' + lastErr + ').', 502);
}

/* ---------- 2. Save the Red Folder PDF to Google Drive ---------- */
async function saveToDrive(job, env) {
  const { key, token, card, jobNumber, customer, year, fileName, pdf } = job;
  if (!key || !token || !/^[0-9a-f]{24}$/.test(card || '') || !fileName || !pdf) fail('bad request');
  if (!env.GOOGLE_REFRESH_TOKEN) fail('Drive saving is not set up in the relay yet.', 501);

  await checkMember(key, token, card);

  const g = await googleToken(env);
  const folder = await findApprovedContracts(g, String(jobNumber || '').trim(), customer, year);
  if (!folder) fail('Could not find the Approved Contracts folder for job #' + jobNumber + ' (' + customer + ', ' + year + ').', 404);

  // Replace the previous copy (same name) so the folder only ever holds the latest one
  const bytes = Uint8Array.from(atob(pdf), ch => ch.charCodeAt(0));
  const existing = await driveList(g, `'${folder.id}' in parents and name = '${q(fileName)}' and trashed = false`);
  let saved;
  if (existing.length) {
    saved = await driveUpload(g, bytes, null, existing[0].id);
    for (const extra of existing.slice(1)) await driveTrash(g, extra.id);
  } else {
    saved = await driveUpload(g, bytes, { name: fileName, parents: [folder.id], mimeType: 'application/pdf' }, null);
  }
  return { ok: true, replaced: existing.length > 0, fileId: saved.id, link: 'https://drive.google.com/file/d/' + saved.id + '/view', folder: folder.path };
}

function q(s) { return String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'"); }
function norm(s) { return String(s || '').toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }

async function googleToken(env) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, refresh_token: env.GOOGLE_REFRESH_TOKEN, grant_type: 'refresh_token' }),
  });
  if (!res.ok) fail('Google did not accept the relay\u2019s Drive sign-in (' + res.status + '). It may need to be set up again.', 502);
  return (await res.json()).access_token;
}
async function gfetch(g, url, init) {
  const res = await fetch(url, { ...(init || {}), headers: { ...((init && init.headers) || {}), Authorization: 'Bearer ' + g } });
  if (!res.ok) fail('Google Drive answered ' + res.status + ': ' + (await res.text()).slice(0, 200), 502);
  return res.json();
}
async function driveList(g, query) {
  const url = 'https://www.googleapis.com/drive/v3/files?' + new URLSearchParams({
    q: query, corpora: 'drive', driveId: SHARED_DRIVE_ID, includeItemsFromAllDrives: 'true', supportsAllDrives: 'true',
    fields: 'files(id,name,parents,mimeType)', pageSize: '100',
  });
  return (await gfetch(g, url)).files || [];
}
async function driveGet(g, id) {
  return gfetch(g, 'https://www.googleapis.com/drive/v3/files/' + id + '?supportsAllDrives=true&fields=id,name,parents');
}
async function driveTrash(g, id) {
  return gfetch(g, 'https://www.googleapis.com/drive/v3/files/' + id + '?supportsAllDrives=true', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) });
}
async function driveUpload(g, bytes, metadata, replaceId) {
  const boundary = 'redfolder' + Date.now();
  const meta = metadata ? JSON.stringify(metadata) : '{}';
  const head = new TextEncoder().encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: application/pdf\r\n\r\n`);
  const tail = new TextEncoder().encode(`\r\n--${boundary}--`);
  const body = new Uint8Array(head.length + bytes.length + tail.length);
  body.set(head, 0); body.set(bytes, head.length); body.set(tail, head.length + bytes.length);
  const url = replaceId
    ? `https://www.googleapis.com/upload/drive/v3/files/${replaceId}?uploadType=multipart&supportsAllDrives=true&fields=id`
    : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id';
  return gfetch(g, url, { method: replaceId ? 'PATCH' : 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body });
}

/* Find "Approved Contracts" for this job:
   1. the folder that holds a "Job #<number> - …" folder (every approved job has one), else
   2. Customer List → customer → year → (town) → Maintenance → Contracts → Approved Contracts */
async function findApprovedContracts(g, jobNumber, customer, year) {
  if (/^\d+$/.test(jobNumber)) {
    const jobFolders = await driveList(g, `mimeType = '${FOLDER}' and name contains 'Job #${jobNumber}' and trashed = false`);
    for (const f of jobFolders) {
      if (!new RegExp('^Job #' + jobNumber + '\\b').test(f.name)) continue;
      const parent = f.parents && f.parents[0] ? await driveGet(g, f.parents[0]) : null;
      if (parent && /^approved contracts$/i.test(parent.name.trim())) return { id: parent.id, path: 'Approved Contracts (next to ' + f.name + ')' };
    }
  }
  const kids = async (id) => driveList(g, `'${id}' in parents and mimeType = '${FOLDER}' and trashed = false`);
  const custs = await kids(CUSTOMER_LIST_FOLDER_ID);
  const want = norm(customer);
  const cust = custs.find(f => norm(f.name) === want) || custs.find(f => want && norm(f.name).startsWith(want.split(' ')[0] + ' ') && norm(f.name).includes(want.split(' ').slice(-1)[0]));
  if (!cust) return null;
  const years = await kids(cust.id);
  const yr = years.find(f => f.name.trim() === String(year)) || null;
  if (!yr) return null;
  // breadth-first, a few levels deep: Maintenance/Contracts/Approved Contracts, with an optional town folder
  let level = [{ id: yr.id, path: [cust.name, yr.name] }];
  for (let depth = 0; depth < 5 && level.length; depth++) {
    const next = [];
    for (const node of level) {
      for (const f of await kids(node.id)) {
        const path = node.path.concat(f.name);
        if (/^approved contracts$/i.test(f.name.trim())) return { id: f.id, path: path.join(' / ') };
        next.push({ id: f.id, path });
      }
    }
    level = next.slice(0, 40);
  }
  return null;
}
