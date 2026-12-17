/* Shared code for the Swing Job Billing Power-Up */
(function () {
  'use strict';
  var CFG = window.SWING_CONFIG;
  var KEY = 'billing';       // card/shared key holding the sheet
  var LIMIT = 4000;          // Trello allows 4096 characters per scope
  var PAGE = 'billing.html'; // editor page; different from the planter's sheet.html so the two links never clash

  var P = {};

  /* item: d = material, u = unit, q = quantity used (billed), cq = quantity on the contract ('' if added by hand) */
  /* cc = cost code (from the Sage Material List when the material is on it) */
  P.newItem = function () { return { d: '', u: '', cc: '', q: '', cq: '' }; };

  /* ---------- Sage Material List (materials.json, copied from Coda every hour) ---------- */
  P.loadSage = function () {
    var url = new URL('./materials.json', window.location.href).href + '?t=' + Math.floor(Date.now() / 600000);
    return fetch(url, { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { return j && j.items && j.items.length ? j : null; }).catch(function () { return null; });
  };
  function nameKey(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
  function unitKey(u) {
    var c = window.SwingContract ? SwingContract.unitOf(CFG, u) : '';
    return c ? c.toLowerCase() : String(u || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  }
  function tokens(s) { return nameKey(s).split(' ').filter(function (w) { return w.length > 1 || /\d/.test(w); }); }
  function similarity(a, b) {
    var A = tokens(a), B = tokens(b); if (!A.length || !B.length) return 0;
    var hit = A.filter(function (w) { return B.indexOf(w) >= 0; }).length;
    return hit / Math.max(A.length, B.length);
  }
  /* Best Sage row for a material name and unit, or null. exact = only an exact name match. */
  P.matchSage = function (sage, d, u, exact) {
    if (!sage || !d) return null;
    var k = nameKey(d), uk = u ? unitKey(u) : '';
    var same = sage.items.filter(function (r) { return nameKey(r.name) === k; });
    if (same.length) return same.filter(function (r) { return uk && unitKey(r.unit) === uk; })[0] || (same.length === 1 || !uk ? same[0] : null) || same[0];
    if (exact) return null;
    var best = null, score = 0;
    sage.items.forEach(function (r) {
      var sc = similarity(d, r.name) + (uk && unitKey(r.unit) === uk ? 0.15 : 0);
      if (sc > score) { score = sc; best = r; }
    });
    return score >= 0.75 ? best : null;
  };
  /* Is this line's material on the Sage list as written? */
  P.inSage = function (sage, m) {
    if (!sage || !(m.d || '').trim()) return true;
    var k = nameKey(m.d);
    return sage.items.some(function (r) { return nameKey(r.name) === k; });
  };
  P.emptySheet = function () {
    return { v: 1, customer: '', address: '', city: '', job: '', service: '', costCode: '', foreman: '', year: '',
             notes: '', contract: null, items: [P.newItem()] };
  };

  /* "Balyasny, Valery | 33629 | Emergency Tree Service" -> customer, job, service */
  P.parseCardName = function (name) {
    name = name || '';
    var parts = name.split('|').map(function (s) { return s.trim(); });
    var customer = (parts[0] || '').replace(/\(.*?\)/g, '').replace(/\s+/g, ' ').replace(/\s+,/g, ',').trim();
    var job = '', service = '';
    for (var i = 1; i < parts.length; i++) {
      if (!job && /^\d{3,7}$/.test(parts[i])) { job = parts[i]; continue; }
      if (job && !service && parts[i]) service = parts[i];
    }
    if (!job) { var mm = name.match(/\b\d{5}\b/); if (mm) job = mm[0]; }
    var y = name.match(/\b20\d\d\b/);
    return { customer: customer, job: job, service: service, year: y ? y[0] : '' };
  };

  P.encode = function (obj) { return LZString.compressToEncodedURIComponent(JSON.stringify(obj)); };
  P.decode = function (str) {
    if (!str) return null;
    try { return JSON.parse(LZString.decompressFromEncodedURIComponent(str)); } catch (e) { return null; }
  };

  P.load = function (t) { return t.get('card', 'shared', KEY).then(P.decode); };

  /* Phone link in the description carries a compact copy: billing.html?card=ID#d=DATA */
  P.phoneUrl = function (cardId, enc) {
    var base = new URL('./' + PAGE, window.location.href);
    return base.origin + base.pathname + '?card=' + encodeURIComponent(cardId) + (enc ? '#d=' + enc : '');
  };
  P.parseDescData = function (desc) {
    var re = /billing\.html\?card=[^#\s)]*#d=([A-Za-z0-9+\-$]+)/g, m, last = null;
    while ((m = re.exec(desc || ''))) last = m[1];
    return last ? P.decode(last) : null;
  };
  /* Load whichever copy was saved most recently (desktop storage or the phone link) */
  P.loadBest = function (t) {
    return Promise.all([
      P.load(t).catch(function () { return null; }),
      t.card('desc').then(function (c) { return P.parseDescData(c && c.desc); }).catch(function () { return null; })
    ]).then(function (r) {
      var a = r[0], b = r[1];
      if (a && b) return (b.ts || 0) > (a.ts || 0) ? b : a;
      return a || b;
    });
  };

  /* ---------- Card custom fields (Cost Code, Customer Name, Job Number, Service, Foreman) ---------- */
  P.cardFields = function (t) {
    return Promise.all([t.board('customFields'), t.card('customFieldItems')]).then(function (r) {
      var defs = (r[0] && r[0].customFields) || [], items = (r[1] && r[1].customFieldItems) || [], out = {};
      items.forEach(function (item) {
        var def = defs.filter(function (f) { return f.id === item.idCustomField; })[0];
        if (!def) return;
        var v = item.value ? (item.value.text != null ? item.value.text : item.value.number) : null;
        if (v == null && item.idValue && def.options) {   // dropdown-type field
          var opt = def.options.filter(function (o) { return o.id === item.idValue; })[0];
          v = opt && opt.value && opt.value.text;
        }
        if (v != null) out[String(def.name || '').trim().toLowerCase()] = String(v).trim();
      });
      return out;
    });
  };

  /* Does this card belong to swing job billing? (Cost Code custom field) */
  P.isSwingCard = function (t) {
    var codes = (CFG.costCodes || []).map(function (c) { return String(c).trim(); });
    if (!codes.length) return Promise.resolve(true);
    var fieldName = String(CFG.costCodeField || 'Cost Code').trim().toLowerCase();
    return P.cardFields(t).then(function (f) {
      return codes.indexOf(String(f[fieldName] || '').trim()) >= 0;
    }).catch(function () { return true; });   // if Trello can't be read, don't hide anything
  };

  P.save = function (t, sheet) {
    var enc = P.encode(sheet);
    if (enc.length > LIMIT) {
      return Promise.reject(new Error('This sheet is too large for Trello to store (' + enc.length +
        ' of ' + LIMIT + ' characters). Shorten some notes or material names.'));
    }
    return t.set('card', 'shared', KEY, enc).then(function () { return enc.length; });
  };

  /* ---------- Shared list of materials and units ----------
     Every material and custom unit saved on any sheet is added here, so it shows up as a
     suggestion on every sheet afterwards. Stored once for the whole Trello workspace
     (falls back to the board). Kept separate from the planter Power-Up's list. */
  var BANK_KEY = 'swingBank';
  function emptyBank() { return { mats: [], units: [] }; }
  P.loadBank = function (t) {
    return t.get('organization', 'shared', BANK_KEY)
      .catch(function () { return t.get('board', 'shared', BANK_KEY); })
      .then(function (s) { var b = P.decode(s) || emptyBank(); b.mats = b.mats || []; b.units = b.units || []; return b; })
      .catch(function () { return emptyBank(); });
  };
  P.allMaterials = function (bank, sage) {
    return uniq((sage ? sage.items.map(function (r) { return r.name; }) : []).concat(CFG.materials || [], (bank && bank.mats) || []));
  };
  P.allUnits = function (bank, sage) {
    return uniq((sage ? sage.items.map(function (r) { return r.unit; }) : []).concat(CFG.units || [], (bank && bank.units) || []));
  };
  function uniq(list) {
    var seen = {}, out = [];
    list.forEach(function (u) { var k = String(u).trim().toLowerCase(); if (k && !seen[k]) { seen[k] = 1; out.push(String(u).trim()); } });
    return out;
  }
  P.rememberCustom = function (t, sheet, bank, sage) {
    bank = JSON.parse(JSON.stringify(bank || emptyBank()));
    var changed = false;
    function has(list, v) { v = v.toLowerCase(); return list.some(function (x) { return String(x).toLowerCase() === v; }); }
    var known = P.allMaterials(bank, sage), units = P.allUnits(bank, sage);
    P.cleanItems(sheet).forEach(function (m) {
      var d = (m.d || '').trim(), u = (m.u || '').trim();
      if (d && !has(known, d)) { bank.mats.push(d); known.push(d); changed = true; }
      if (u && !has(units, u)) { bank.units.push(u); units.push(u); changed = true; }
    });
    if (!changed) return Promise.resolve(bank);
    bank.mats.sort(function (a, b) { return a.toLowerCase() < b.toLowerCase() ? -1 : 1; });
    var enc = P.encode(bank);
    if (enc.length > LIMIT) return Promise.resolve(bank);   // list full: skip rather than lose anything
    return t.set('organization', 'shared', BANK_KEY, enc)
      .catch(function () { return t.set('board', 'shared', BANK_KEY, enc); })
      .then(function () { return bank; }, function () { return bank; });
  };

  P.num = function (v) {
    if (v === null || v === undefined || v === '') return NaN;
    var s = String(v).replace(/,/g, '').trim();
    var mixed = s.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)$/); if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
    var frac = s.match(/^(\d+)\s*\/\s*(\d+)$/); if (frac) return Number(frac[1]) / Number(frac[2]);
    return Number(s);
  };
  P.fmt = function (n) { return isNaN(n) ? '' : String(Math.round(n * 100) / 100); };

  P.cleanItems = function (sheet) {
    return (sheet.items || []).filter(function (m) { return (m.d || '').trim() || String(m.q || '').trim(); });
  };
  /* How a line compares with the contract: 'same', 'more', 'less', 'added' (not on contract) or 'removed' (used 0) */
  P.change = function (m) {
    var cq = P.num(m.cq), q = P.num(m.q);
    if (isNaN(cq)) return 'added';
    if (isNaN(q)) return 'same';
    if (q === 0 && cq > 0) return 'removed';
    if (q > cq) return 'more';
    if (q < cq) return 'less';
    return 'same';
  };
  P.stats = function (sheet) {
    var items = P.cleanItems(sheet), fromContract = 0, changed = 0;
    items.forEach(function (m) {
      if (!isNaN(P.num(m.cq))) fromContract++;
      if (P.change(m) !== 'same') changed++;
    });
    return { items: items.length, fromContract: fromContract, changed: changed };
  };

  /* Name shown in Trello: "Balyasny, Valery - 33629 - Swing Job Billing.pdf" */
  P.fileName = function (d) {
    var bits = [(d.customer || 'Customer').trim(), d.job, 'Swing Job Billing'];
    return bits.filter(Boolean).join(' - ').replace(/[^A-Za-z0-9 ,._-]/g, '').replace(/\s+/g, ' ').trim() + '.pdf';
  };

  /* ---------- PDF ---------- */
  P.buildPdf = function (d, meta) {
    var jsPDF = window.jspdf.jsPDF;
    var doc = new jsPDF({ unit: 'pt', format: 'letter' });
    var W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
    var M = 48, R = W - M, CW = W - 2 * M, TOP = 48, BOTTOM = H - 58;
    var GREEN = [46, 74, 47], INK = [31, 42, 31], MUTED = [107, 111, 102], LINE = [226, 223, 213], SOFT = [244, 242, 236],
        AMBER = [138, 92, 0], AMBER_BG = [253, 246, 216];
    var st = P.stats(d), items = P.cleanItems(d), y = TOP;

    function color(c) { doc.setTextColor(c[0], c[1], c[2]); }
    function font(style, size) { doc.setFont('helvetica', style); doc.setFontSize(size); }
    function fill(c) { doc.setFillColor(c[0], c[1], c[2]); }
    function stroke(c) { doc.setDrawColor(c[0], c[1], c[2]); }
    function wrap(str, width) { return doc.splitTextToSize(String(str || ''), width); }
    function newPage() { doc.addPage(); y = TOP; }
    function need(h) { if (y + h > BOTTOM) { newPage(); return true; } return false; }

    /* ---- header: job info on the left, quick stats on the right ---- */
    var stats = [[String(st.items), 'MATERIALS'], [String(st.fromContract), 'ON CONTRACT'], [String(st.changed), 'CHANGED']];
    var bw = 66, bh = 46, gap = 8, statsW = stats.length * bw + (stats.length - 1) * gap;
    var leftW = CW - statsW - 24;

    font('bold', 9); color(GREEN);
    doc.text([d.year, 'Swing Job Billing'].filter(Boolean).join('  \u00B7  ').toUpperCase(), M, y + 8, { charSpace: 0.8 });
    font('bold', 22); color(INK);
    var nameLines = wrap(d.customer || 'Customer', leftW);
    nameLines.forEach(function (ln, i) { doc.text(ln, M, y + 32 + i * 25); });
    var ly = y + 32 + (nameLines.length - 1) * 25 + 20;
    font('normal', 11); color(INK);
    [d.address, d.city].filter(Boolean).forEach(function (ln) { doc.text(wrap(ln, leftW)[0], M, ly); ly += 15; });
    color(MUTED);
    var line2 = [d.job ? 'Job #' + d.job : '', d.service].filter(Boolean).join('   \u00B7   ');
    if (line2) { wrap(line2, leftW).forEach(function (ln) { doc.text(ln, M, ly); ly += 15; }); }
    var line3 = [d.costCode ? 'Job cost code ' + d.costCode : '', d.foreman ? 'Foreman: ' + d.foreman : ''].filter(Boolean).join('   \u00B7   ');
    if (line3) { doc.text(wrap(line3, leftW)[0], M, ly); ly += 15; }

    stats.forEach(function (s, i) {
      var x = R - statsW + i * (bw + gap);
      fill(i === 2 && st.changed ? AMBER_BG : SOFT); doc.roundedRect(x, y, bw, bh, 5, 5, 'F');
      font('bold', 18); color(INK); doc.text(s[0], x + bw / 2, y + 24, { align: 'center' });
      font('bold', 6.5); color(MUTED); doc.text(s[1], x + bw / 2, y + 37, { align: 'center', charSpace: 0.5 });
    });

    y = Math.max(ly, y + bh) + 8;
    fill(GREEN); doc.rect(M, y, CW, 2, 'F');
    y += 20;

    /* ---- contract + notes ---- */
    if (d.contract && d.contract.name) {
      font('bold', 7.5); color(MUTED); doc.text('CONTRACT', M, y + 4, { charSpace: 0.6 });
      font('normal', 10); color(INK); doc.text(wrap(d.contract.name, CW - 70)[0], M + 62, y + 4);
      y += 18;
    }
    if ((d.notes || '').trim()) {
      font('normal', 10.5);
      var nl = wrap(d.notes.trim(), CW - 24);
      var nh = 24 + nl.length * 14;
      need(nh + 10);
      fill(SOFT); doc.roundedRect(M, y, CW, nh, 5, 5, 'F');
      font('bold', 7.5); color(MUTED); doc.text('NOTES', M + 12, y + 15, { charSpace: 0.6 });
      font('normal', 10.5); color(INK);
      nl.forEach(function (ln, i) { doc.text(ln, M + 12, y + 30 + i * 14); });
      y += nh + 18;
    }

    /* ---- materials table: Material | Unit | Contract | Billed ---- */
    var BQ = R - 8, CQ = R - 74, CCX = R - 176, UX = R - 252, DW = UX - M - 16, ROW = 20, sage = meta && meta.sage;
    function head(cont) {
      font('bold', 10); color(GREEN);
      doc.text('MATERIALS TO BILL' + (cont ? '  (CONTINUED)' : ''), M, y + 10, { charSpace: 0.8 });
      y += 16; fill(GREEN); doc.rect(M, y, CW, 1.5, 'F'); y += 4;
      font('bold', 7.5); color(MUTED);
      doc.text('MATERIAL', M + 8, y + 11, { charSpace: 0.6 });
      doc.text('UNIT', UX, y + 11, { charSpace: 0.6 });
      doc.text('COST CODE', CCX, y + 11, { charSpace: 0.6 });
      doc.text('CONTRACT', CQ, y + 11, { align: 'right', charSpace: 0.6 });
      doc.text('BILLED', BQ, y + 11, { align: 'right', charSpace: 0.6 });
      y += 16;
    }
    need(16 + 20 + ROW * 3);
    head(false);
    if (!items.length) { font('italic', 10); color(MUTED); doc.text('No materials listed.', M + 8, y + 14); y += 26; }
    items.forEach(function (m, k) {
      var ch = P.change(m);
      var note = ch === 'added' ? 'Not on contract' : ch === 'removed' ? 'Not used' : ch === 'more' ? 'More than contract' : ch === 'less' ? 'Less than contract' : '';
      if (!P.inSage(sage, m)) note = (note ? note + '  \u00B7  ' : '') + 'Not in Sage list';
      var dl = wrap(m.d || '(no name)', DW);
      var rh = Math.max(ROW, 8 + dl.length * 13 + (note ? 11 : 0));
      if (y + rh > BOTTOM) { newPage(); head(true); }
      if (ch !== 'same' || !P.inSage(sage, m)) { fill(AMBER_BG); doc.rect(M, y, CW, rh, 'F'); }
      else if (k % 2 === 0) { fill(SOFT); doc.rect(M, y, CW, rh, 'F'); }
      font('normal', 11); color(INK); dl.forEach(function (ln, j) { doc.text(ln, M + 8, y + 14 + j * 13); });
      if (note) { font('bold', 7.5); color(AMBER); doc.text(note.toUpperCase(), M + 8, y + 14 + dl.length * 13 - 1, { charSpace: 0.4 }); }
      font('normal', 10.5); color(MUTED); doc.text(wrap(m.u || '', CCX - UX - 8)[0] || '', UX, y + 14);
      doc.text(String(m.cc || ''), CCX, y + 14);
      doc.text(isNaN(P.num(m.cq)) ? '\u2014' : String(m.cq), CQ, y + 14, { align: 'right' });
      font('bold', 11); color(ch === 'same' ? INK : AMBER); doc.text(String(m.q === '' || m.q == null ? '\u2014' : m.q), BQ, y + 14, { align: 'right' });
      y += rh;
      stroke(LINE); doc.setLineWidth(0.5); doc.line(M, y, R, y);
    });

    /* ---- footer on every page ---- */
    var pages = doc.getNumberOfPages();
    var footLeft = [d.customer, d.job ? 'Job #' + d.job : '', d.service].filter(Boolean).join('   \u00B7   ');
    var when = 'Updated ' + (meta && meta.when ? meta.when : new Date().toLocaleString()) + (meta && meta.by ? ' by ' + meta.by : '');
    for (var p = 1; p <= pages; p++) {
      doc.setPage(p);
      stroke(LINE); doc.setLineWidth(0.6); doc.line(M, H - 40, R, H - 40);
      font('normal', 8); color(MUTED);
      doc.text(wrap(footLeft, CW / 2)[0] || '', M, H - 28);
      doc.text(when + '   \u00B7   Page ' + p + ' of ' + pages, R, H - 28, { align: 'right' });
    }
    return doc;
  };

  /* ---------- Trello REST (needs the one-time "Allow") ---------- */
  P.isAuthorized = function (t) { return t.getRestApi().isAuthorized().catch(function () { return false; }); };
  P.authorize = function (t) { return t.getRestApi().authorize({ scope: 'read,write', expiration: 'never' }); };
  function notAuth() { var e = new Error('NOT_AUTHORIZED'); e.code = 'NOT_AUTHORIZED'; return e; }
  function rest(t) {
    return Promise.all([t.getRestApi().getToken(), t.card('id')]).then(function (r) {
      if (!r[0]) throw notAuth();
      return { token: r[0], cardId: r[1].id, auth: 'key=' + encodeURIComponent(CFG.appKey) + '&token=' + encodeURIComponent(r[0]) };
    });
  }

  /* ---------- Copy of the sheet in the card description (link that opens it on a phone) ---------- */
  P.summaryMarkdown = function (d, cardId, withData) {
    return '[' + (CFG.phoneLinkText || 'Swing Job Billing Sheet') + '](' + P.phoneUrl(cardId, withData ? P.encode(d) : '') + ')';
  };
  var LINK_RE = /\[[^\]\n]*\]\((?:https?:\/\/[^)\s]*billing\.html\?card=[^)\s]*)(?:\s+"[^"]*")?\)/g;
  var BARE_RE = /https?:\/\/\S*billing\.html\?card=\S*/g;
  /* Put our link in the description, replacing an older one. Everything else (including the planter link) stays. */
  P.mergeDescription = function (desc, block) {
    desc = desc || '';
    var placed = false;
    desc = desc.replace(LINK_RE, function () { if (placed) return ''; placed = true; return '\u0000'; });
    desc = desc.replace(BARE_RE, function () { if (placed) return ''; placed = true; return '\u0000'; });
    if (placed) {
      var parts = desc.split('\u0000');
      desc = parts.shift() + block + parts.join('');
      return desc.replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '');
    }
    return desc.replace(/\s+$/, '') + (desc.trim() ? '\n\n' : '') + block;
  };
  P.updateDescription = function (t, d) {
    if (CFG.writeSummaryToDescription === false) return Promise.resolve();
    return rest(t).then(function (c) {
      return fetch('https://api.trello.com/1/cards/' + c.cardId + '?fields=desc&' + c.auth)
        .then(function (res) { if (!res.ok) throw new Error('Could not read the card description'); return res.json(); })
        .then(function (card) {
          var next = P.mergeDescription(card.desc, P.summaryMarkdown(d, c.cardId, true));
          if (next.length > 16000) next = P.mergeDescription(card.desc, P.summaryMarkdown(d, c.cardId, false));
          if (next === card.desc) return;
          var body = new URLSearchParams(); body.append('desc', next);
          return fetch('https://api.trello.com/1/cards/' + c.cardId + '?' + c.auth, { method: 'PUT', body: body })
            .then(function (res) { if (!res.ok) throw new Error('Could not update the card description'); });
        });
    });
  };

  /* ---------- Attach the billing PDF (replacing the previous one) ---------- */
  P.attachPdf = function (t, blob, filename, oldId) {
    return rest(t).then(function (c) {
      var fd = new FormData();
      fd.append('key', CFG.appKey);
      fd.append('token', c.token);
      fd.append('name', filename);
      fd.append('mimeType', 'application/pdf');
      fd.append('setCover', 'false');
      fd.append('file', blob, filename.replace(/,/g, '').replace(/\s+/g, ' '));
      return fetch('https://api.trello.com/1/cards/' + c.cardId + '/attachments', { method: 'POST', body: fd })
        .then(function (res) {
          if (res.status === 401) throw notAuth();
          if (!res.ok) return res.text().then(function (m) { throw new Error('Trello refused the PDF: ' + m); });
          return res.json();
        })
        .then(function (att) { return P.removeOldPdfs(c, att.id, oldId).then(function () { return att; }); });
    });
  };

  /* Delete every older billing PDF on the card: the one we remember plus any attachment named
     like "\u2026 - 12345 - Swing Job Billing.pdf". The contract and every other file are never touched. */
  var OUR_PDF = /^.+ - .*Swing Job Billing\.pdf$/i;
  P.isOurPdf = function (name) { return OUR_PDF.test(name || ''); };
  P.removeOldPdfs = function (c, keepId, oldId) {
    function del(id) {
      return fetch('https://api.trello.com/1/cards/' + c.cardId + '/attachments/' + id + '?' + c.auth, { method: 'DELETE' }).catch(function () {});
    }
    return fetch('https://api.trello.com/1/cards/' + c.cardId + '/attachments?fields=id,name&' + c.auth)
      .then(function (r) { return r.ok ? r.json() : []; }).catch(function () { return []; })
      .then(function (list) {
        var ids = {};
        (list || []).forEach(function (a) {
          if (a.id === keepId) return;
          if (OUR_PDF.test(a.name || '') || (a.id === oldId && OUR_PDF.test(a.name || ''))) ids[a.id] = 1;
        });
        return Promise.all(Object.keys(ids).map(del));
      });
  };

  /* ---------- The contract PDF on the card ---------- */
  /* Every uploaded PDF on the card that isn't a billing or planter sheet, newest first */
  P.contractFiles = function (t) {
    return rest(t).then(function (c) {
      return fetch('https://api.trello.com/1/cards/' + c.cardId + '/attachments?fields=id,name,fileName,url,mimeType,date,bytes,isUpload&' + c.auth)
        .then(function (res) {
          if (res.status === 401) throw notAuth();
          if (!res.ok) throw new Error('Could not list the files on this card');
          return res.json();
        })
        .then(function (list) {
          return (list || []).filter(function (a) {
            var n = a.name || a.fileName || '';
            var isPdf = /pdf/i.test(a.mimeType || '') || /\.pdf$/i.test(n) || /\.pdf$/i.test(a.fileName || '');
            return a.isUpload !== false && isPdf && !OUR_PDF.test(n) && !/Planter Design\.pdf$/i.test(n);
          }).sort(function (a, b) { return (b.date || '') < (a.date || '') ? -1 : 1; });
        });
    });
  };

  /* Download one attachment's bytes. Browsers block most direct downloads from Trello, so this tries,
     in order: the relay in config.contractProxy (if set), Trello's API with key/token in the address,
     then Trello's API with an Authorization header. The error lists what each attempt got. */
  P.downloadFile = function (t, att) {
    return rest(t).then(function (c) {
      var fname = att.fileName || att.name || 'contract.pdf';
      if (!/%[0-9A-F]{2}/i.test(fname)) fname = encodeURIComponent(fname);
      var api = 'https://api.trello.com/1/cards/' + c.cardId + '/attachments/' + att.id + '/download/' + fname;
      var header = { Authorization: 'OAuth oauth_consumer_key="' + CFG.appKey + '", oauth_token="' + c.token + '"' };
      var tries = [];
      if (CFG.contractProxy) tries.push({ label: 'relay', go: function () {
        return fetch(CFG.contractProxy, { method: 'POST', headers: { 'Content-Type': 'text/plain' },
          body: JSON.stringify({ card: c.cardId, attachment: att.id, key: CFG.appKey, token: c.token }) });
      } });
      tries.push({ label: 'address', go: function () { return fetch(api + '?' + c.auth); } });
      tries.push({ label: 'header', go: function () { return fetch(api, { headers: header }); } });
      var notes = [];
      function attempt(i) {
        if (i >= tries.length) {
          var e = new Error('Trello would not send the contract (' + notes.join('; ') + ').' +
            (CFG.contractProxy ? '' : ' Set up the contract relay (see the setup guide).'));
          throw e;
        }
        return tries[i].go().then(function (res) {
          if (!res.ok) throw new Error(String(res.status));
          return res.arrayBuffer();
        }).then(function (buf) {
          var head = String.fromCharCode.apply(null, new Uint8Array(buf.slice(0, 5)));
          if (head !== '%PDF-') throw new Error('not a PDF');
          return buf;
        }).catch(function (err) {
          notes.push(tries[i].label + ': ' + ((err && err.message) || err));
          return attempt(i + 1);
        });
      }
      return attempt(0);
    });
  };

  /* Read a contract and return { lines, found: [{q,u,d,raw,sure}] } */
  P.readContract = function (t, att) {
    return P.downloadFile(t, att).then(function (buf) { return SwingContract.pdfLines(new Uint8Array(buf)); })
      .then(function (lines) { return { lines: lines, found: SwingContract.parse(lines, CFG) }; });
  };

  /* tiny DOM helper: el('div', {class:'x'}, [children or strings]) – always uses textContent */
  P.el = function (tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v;
      else if (k === 'checked') n.checked = !!v;
      else if (v !== false && v !== null && v !== undefined) n.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) {
      if (c === null || c === undefined || c === false) return;
      n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
    });
    return n;
  };

  P.iconUrl = function () { return new URL('./icon.svg', window.location.href).href; };

  window.Swing = P;
})();
