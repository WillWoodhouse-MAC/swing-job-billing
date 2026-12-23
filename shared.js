/* Shared code for the Swing Job Billing Power-Up */
(function () {
  'use strict';
  var CFG = window.SWING_CONFIG;
  var KEY = 'billing';       // card/shared key holding the sheet
  var LIMIT = 4000;          // Trello allows 4096 characters per scope
  var PAGE = 'billing.html'; // editor page; different from the planter's sheet.html so the two links never clash

  var P = {};

  /* item: d = material, u = unit, q = quantity used (billed), cq = quantity on the contract ('' if added by hand),
     a = actual quantity crews entered (from Coda's Materials Used Report; '' until fetched) */
  /* pn = Sage part number (from the Sage Material List when the material is on it) */
  P.newItem = function () { return { d: '', u: '', pn: '', q: '', cq: '', n: '', a: '' }; };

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
  /* The Sage row for a line: by part number first, then by name + unit */
  P.sageRow = function (sage, m) {
    if (!sage) return null;
    if (m.pn) { var byPart = sage.items.filter(function (r) { return String(r.part) === String(m.pn); })[0]; if (byPart) return byPart; }
    return P.matchSage(sage, m.d, m.u, true);
  };
  /* Units a material comes in, from the Sage list (Debris Removal: Cu/yd, Load, Semi Ld., Ton) */
  P.sageUnits = function (sage, name) {
    if (!sage || !name) return [];
    var k = nameKey(name), out = [];
    sage.items.forEach(function (r) { if (nameKey(r.name) === k && r.unit && out.indexOf(r.unit) < 0) out.push(r.unit); });
    return out;
  };
  /* Fill in missing part numbers from the Sage list (sheets saved before part numbers were used) */
  P.fillParts = function (sheet, sage) {
    if (!sage) return;
    (sheet.sections || []).forEach(function (sec) {
      (sec.items || []).forEach(function (m) { if (!m.pn && (m.d || '').trim()) { var r = P.matchSage(sage, m.d, m.u, true); if (r) m.pn = r.part; } });
    });
  };
  /* Part class for grouping ('' when unknown) */
  P.partClass = function (sage, m) { var r = P.sageRow(sage, m); return r && r.pc ? String(r.pc) : ''; };
  /* Group by part class (numeric order), then alphabetical by material; lines not on the Sage list last */
  P.sortItems = function (items, sage) {
    function key(m) {
      var pc = P.partClass(sage, m), n = parseFloat(pc);
      return { known: pc ? 0 : 1, num: isNaN(n) ? Infinity : n, pc: pc, d: (m.d || '').trim().toLowerCase(), blank: (m.d || '').trim() ? 0 : 1 };
    }
    return items.slice().sort(function (a, b) {
      var A = key(a), B = key(b);
      return A.blank - B.blank || A.known - B.known || A.num - B.num || (A.pc < B.pc ? -1 : A.pc > B.pc ? 1 : 0) || (A.d < B.d ? -1 : A.d > B.d ? 1 : 0);
    });
  };

  /* Is this line's material on the Sage list as written? */
  P.inSage = function (sage, m) {
    if (!sage || !(m.d || '').trim()) return true;
    var k = nameKey(m.d);
    return sage.items.some(function (r) { return nameKey(r.name) === k; });
  };
  /* A sheet holds one section per contract PDF (plus any sections added by hand).
     section: { contract: {id, name, at, local} | null, title, notes, items: [...] } */
  P.newSection = function (contract) {
    return { contract: contract || null, title: '', notes: '', items: [] };
  };
  P.emptySheet = function () {
    return { v: 2, customer: '', address: '', city: '', job: '', service: '', costCode: '', foreman: '', foremanAuto: false,
             year: '', completed: '', completedAuto: false, notes: '', sections: [] };
  };
  /* Bring an older one-table sheet (v1) up to sections */
  P.normalize = function (d) {
    if (!d) return d;
    if (!d.sections) {
      var items = (d.items || []).filter(function (m) { return (m.d || '').trim() || String(m.q || '').trim(); });
      d.sections = (items.length || d.contract) ? [{ contract: d.contract || null, title: '', notes: '', items: items }] : [];
      delete d.items; delete d.contract;
    }
    d.sections.forEach(function (sec) { sec.items = sec.items || []; sec.notes = sec.notes || ''; sec.title = sec.title || ''; });
    d.v = 2;
    return d;
  };
  /* Card due date (UTC timestamp) -> "2026-12-17" in the viewer's time zone */
  P.dueToDate = function (due) {
    if (!due) return '';
    var d = new Date(due); if (isNaN(d)) return '';
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  /* "2026-12-17" -> "Dec 17, 2026" */
  P.niceDate = function (iso) {
    var m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return String(iso || '');
    return new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  };
  /* A new email about this job: subject "Pass, Michelle \u2013 Job #34001 \u2013 Planting", no body,
     so the sender's own email signature is added as usual. The subject names the job, so each job gets its own thread. */
  P.emailParts = function (d) {
    var subject = [d.customer, d.job ? 'Job #' + d.job : '', d.service].filter(Boolean).join(' \u2013 ');
    var to = CFG.emailTo || '', cc = CFG.emailCc || '';
    return {
      gmail: 'https://mail.google.com/mail/?view=cm&fs=1' + (to ? '&to=' + encodeURIComponent(to) : '') + (cc ? '&cc=' + encodeURIComponent(cc) : '') +
             '&su=' + encodeURIComponent(subject),
      mailto: 'mailto:' + encodeURIComponent(to).replace(/%40/g, '@').replace(/%2C/g, ',') + '?subject=' + encodeURIComponent(subject) +
              (cc ? '&cc=' + encodeURIComponent(cc) : '')
    };
  };
  P.sectionTitle = function (sec, i) {
    if (sec.contract && sec.contract.name) return sec.contract.name.replace(/\.pdf$/i, '');
    return (sec.title || '').trim() || 'Additional materials';
  };
  /* Foreman from the board name: "6-1-4 - Humberto Oloarte" -> "Humberto Oloarte".
     Boards whose name after the numbers isn't a person's name are ignored. */
  var NOT_A_NAME = /\b(service|services|request|requests|completed|complete|holding|approved|work|board|billing|billed|seasonal|construction|maintenance|crew|jobs?|template|archive|subcontract\w*|inventory|not|planter\w*|swing|office|sales|tree|lawn|design|estimat\w*|previous|years?)\b/i;
  P.foremanFromBoard = function (name) {
    var m = String(name || '').match(/^\s*\d+(?:[-.]\d+)*\s*[-\u2013\u2014:]\s*(.+?)\s*$/);
    if (!m) return '';
    var rest = m[1];
    var words = rest.split(/\s+/);
    if (/\d/.test(rest) || words.length < 2 || words.length > 4 || NOT_A_NAME.test(rest)) return '';
    if (!/^[A-Za-z\u00C0-\u024F'.\- ]+$/.test(rest)) return '';
    return rest;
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

  /* Sheets are stored compactly (Trello allows ~4,000 characters per card): materials become short arrays */
  function packSheet(d) {
    return { v: 3, c: d.customer || '', a: d.address || '', ci: d.city || '', j: d.job || '', s: d.service || '', k: d.costCode || '',
      f: d.foreman || '', fa: d.foremanAuto ? 1 : 0, cd: d.completed || '', cda: d.completedAuto ? 1 : 0, y: d.year || '', n: d.notes || '', ts: d.ts || 0, up: d.updated || '', by: d.by || '', p: d.pdfId || '',
      h: [d.contractHours || '', d.contractHoursAuto ? 1 : 0, d.sageHours || '', d.billedHours || '', d.materialCost || '', d.revenue || '', d.sageHoursAuto ? 1 : 0],
      x: (d.sections || []).map(function (sec) {
        var c = sec.contract;
        return [c ? c.id : '', c ? c.name : '', c ? (c.at || '') : '', sec.title || '', sec.notes || '',
          (sec.items || []).map(function (m) {
            var a = [m.d || '', m.u || '', m.pn || '', String(m.q == null ? '' : m.q), String(m.cq == null ? '' : m.cq)];
            var note = (m.n || '').trim(), act = String(m.a == null ? '' : m.a);
            if (note || act) a.push(note);
            if (act) a.push(act);
            return a;
          }),
          c && c.total != null ? c.total : null, sec.kind || ''];
      }) };
  }
  function unpackSheet(o) {
    if (!o) return null;
    if (!o.x) return P.normalize(o);            // older format
    return { v: 2, customer: o.c, address: o.a, city: o.ci, job: o.j, service: o.s, costCode: o.k, foreman: o.f, foremanAuto: !!o.fa, completed: o.cd || '', completedAuto: !!o.cda,
      year: o.y, notes: o.n, ts: o.ts, updated: o.up, by: o.by, pdfId: o.p,
      contractHours: (o.h || [])[0] || '', contractHoursAuto: !!(o.h || [])[1], sageHours: (o.h || [])[2] || '', billedHours: (o.h || [])[3] || '', materialCost: (o.h || [])[4] || '', revenue: (o.h || [])[5] || '', sageHoursAuto: !!(o.h || [])[6],
      sections: o.x.map(function (r) {
        return { contract: r[0] || r[1] ? { id: r[0], name: r[1], at: r[2], local: /^local-/.test(r[0]), total: r[6] == null ? null : r[6] } : null, title: r[3], notes: r[4], kind: r[7] || '',
          items: (r[5] || []).map(function (a) { return { d: a[0], u: a[1], pn: o.v >= 3 ? a[2] : '', q: a[3], cq: a[4], n: a[5] || '', a: a[6] || '' }; }) };
      }) };
  }
  P.encodeSheet = function (d) { return P.encode(packSheet(d)); };
  P.decodeSheet = function (str) { return unpackSheet(P.decode(str)); };
  P.load = function (t) { return t.get('card', 'shared', KEY).then(P.decodeSheet); };

  /* Phone link in the description carries a compact copy: billing.html?card=ID#d=DATA */
  P.phoneUrl = function (cardId, enc) {
    var base = new URL('./' + PAGE, window.location.href);
    return base.origin + base.pathname + '?card=' + encodeURIComponent(cardId) + (enc ? '#d=' + enc : '');
  };
  P.parseDescData = function (desc) {
    var re = /billing\.html\?card=[^#\s)]*#d=([A-Za-z0-9+\-$]+)/g, m, last = null;
    while ((m = re.exec(desc || ''))) last = m[1];
    return last ? P.decodeSheet(last) : null;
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

  /* Does this card belong to swing job billing? (Cost Code custom field; one matching code is enough) */
  P.isSwingCard = function (t) {
    var codes = (CFG.costCodes || []).map(function (c) { return String(c).trim(); });
    if (!codes.length) return Promise.resolve(true);
    var fieldName = String(CFG.costCodeField || 'Cost Code').trim().toLowerCase();
    return P.cardFields(t).then(function (f) {
      // the field can hold several codes ("3900, 9900", "3900 / 2250", "3900-9900"): any one match is enough
      var onCard = String(f[fieldName] || '').match(/\d+/g) || [];
      return onCard.some(function (c) { return codes.indexOf(c) >= 0; });
    }).catch(function () { return true; });   // if Trello can't be read, don't hide anything
  };

  P.save = function (t, sheet) {
    var enc = P.encodeSheet(sheet);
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
  P.money$ = function (n) {
    if (n === null || n === undefined || isNaN(n)) return '\u2014';
    var s = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return (n < 0 ? '-$' : '$') + s;
  };
  P.pct = function (n) { return isNaN(n) || !isFinite(n) ? '\u2014' : (Math.round(n * 1000) / 10) + '%'; };

  /* Rates (config.js can override; these are the agreed figures) */
  P.rates = function () {
    return {
      labor: Number(CFG.laborRate || 28.18),
      ohLow: Number(CFG.overheadRateLow || 22.28),     // direct overhead, excluding taxes and equipment
      ohHigh: Number(CFG.overheadRateHigh || 32.80)    // direct overhead, including taxes and equipment
    };
  };
  /* Revenue = the Contract Total of every contract on the sheet, unless someone typed a figure */
  P.contractRevenue = function (d) {
    var sum = 0, found = 0;
    (d.sections || []).forEach(function (sec) { if (sec.contract && typeof sec.contract.total === 'number' && !isNaN(sec.contract.total)) { sum += sec.contract.total; found++; } });
    return found ? sum : NaN;
  };
  /* Everything the PROFIT and HOURS boxes and the hours lines show */
  P.figures = function (d) {
    var r = P.rates();
    var typedRevenue = P.num(d.revenue), autoRevenue = P.contractRevenue(d);
    var revenue = !isNaN(typedRevenue) ? typedRevenue : autoRevenue;
    var material = P.num(d.materialCost), contractH = P.num(d.contractHours), sageH = P.num(d.sageHours), typedBilled = P.num(d.billedHours);
    var billedH = !isNaN(typedBilled) ? typedBilled : contractH;   // billed = contract hours until someone types a number
    var labor = sageH * r.labor, ohLow = sageH * r.ohLow, ohHigh = sageH * r.ohHigh;
    var m0 = isNaN(material) ? 0 : material;
    var profitLow = revenue - m0 - labor - ohLow, profitHigh = revenue - m0 - labor - ohHigh;
    return {
      rates: r, revenue: revenue, revenueTyped: !isNaN(typedRevenue), autoRevenue: autoRevenue, material: material,
      contractHours: contractH, sageHours: sageH, billedHours: billedH, billedTyped: !isNaN(typedBilled),
      contractMinusSage: contractH - sageH, contractMinusBilled: contractH - billedH,
      labor: labor, ohLow: ohLow, ohHigh: ohHigh, profitLow: profitLow, profitHigh: profitHigh,
      pctLow: profitLow / revenue, pctHigh: profitHigh / revenue,
      hoursProfit: contractH - sageH, hoursPct: (contractH - sageH) / contractH
    };
  };

  P.cleanSectionItems = function (sec) {
    return (sec.items || []).filter(function (m) { return (m.d || '').trim() || String(m.q || '').trim(); });
  };
  /* Every material on the sheet, all sections together */
  P.cleanItems = function (sheet) {
    var out = [];
    (sheet.sections || []).forEach(function (sec) { out = out.concat(P.cleanSectionItems(sec)); });
    return out;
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
    var contracts = (sheet.sections || []).filter(function (sec) { return sec.contract; }).length;
    return { items: items.length, fromContract: fromContract, changed: changed, sections: (sheet.sections || []).length, contracts: contracts };
  };

  /* ---------- Actual quantities from Coda (what crews entered on their timesheets) ----------
     rows: [{ name, unit, qty }] for the whole job. Each contract line gets its actual; materials crews
     used that aren't on any contract go into a "Not on contract" section, billed at the actual amount. */
  P.CODA_SECTION = 'Not on contract (from crew timesheets)';
  P.applyActuals = function (sheet, sage, rows) {
    function fmtQ(x) { return String(Math.round(x * 1000) / 1000); }
    function keyOf(name, unit, pn) {
      var r = pn ? (sage && sage.items.filter(function (x) { return String(x.part) === String(pn); })[0]) : P.matchSage(sage, name, unit, true);
      if (r && r.part) return 'p' + r.part;
      return 'n' + nameKey(name) + '|' + unitKey(unit);
    }
    // what crews used, by material
    var used = {}, order = [];
    rows.forEach(function (r) {
      var hit = P.matchSage(sage, r.name, r.unit, true);
      var k = keyOf(r.name, r.unit, hit ? hit.part : '');
      if (!used[k]) { used[k] = { qty: 0, name: hit ? hit.name : r.name, unit: hit ? hit.unit : r.unit, pn: hit ? hit.part : '', taken: false }; order.push(k); }
      used[k].qty += r.qty;
    });
    var extra = null;
    (sheet.sections || []).forEach(function (sec) { if (sec.kind === 'coda') extra = sec; });
    // contract lines (every section except the "Not on contract" one)
    (sheet.sections || []).forEach(function (sec) {
      if (sec === extra) return;
      (sec.items || []).forEach(function (m) {
        if (!(m.d || '').trim()) return;
        var u = used[keyOf(m.d, m.u, m.pn)];
        if (u && !u.taken) { m.a = fmtQ(u.qty); u.taken = true; }
        else m.a = '0';            // not entered by crews (or already counted on an earlier line)
      });
    });
    // materials used but not on a contract
    var left = order.filter(function (k) { return !used[k].taken; });
    if (!extra && left.length) { extra = P.newSection(null); extra.kind = 'coda'; extra.title = P.CODA_SECTION; sheet.sections.push(extra); }
    if (extra) {
      var keep = [];
      (extra.items || []).forEach(function (m) {
        if (!(m.d || '').trim()) return;
        var k = keyOf(m.d, m.u, m.pn), u = used[k], untouched = String(m.q) === String(m.a);
        if (u && !u.taken) { var v = fmtQ(u.qty); if (untouched) m.q = v; m.a = v; u.taken = true; keep.push(m); }
        else if (!untouched || m.n) { m.a = '0'; keep.push(m); }   // someone changed it: keep it
      });
      order.forEach(function (k) {
        var u = used[k]; if (u.taken) return;
        var v = fmtQ(u.qty);
        keep.push({ d: u.name, u: u.unit, pn: u.pn || '', q: v, cq: '', n: '', a: v }); u.taken = true;
      });
      extra.items = keep;
      sheet.sections.splice(sheet.sections.indexOf(extra), 1);              // always the last section
      if (keep.length || (extra.notes || '').trim()) sheet.sections.push(extra);
    }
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
    var st = P.stats(d), y = TOP;

    function color(c) { doc.setTextColor(c[0], c[1], c[2]); }
    function font(style, size) { doc.setFont('helvetica', style); doc.setFontSize(size); }
    function fill(c) { doc.setFillColor(c[0], c[1], c[2]); }
    function stroke(c) { doc.setDrawColor(c[0], c[1], c[2]); }
    function wrap(str, width) { return doc.splitTextToSize(String(str || ''), width); }
    function newPage() { doc.addPage(); y = TOP; }
    function need(h) { if (y + h > BOTTOM) { newPage(); return true; } return false; }

    /* ---- header: job info on the left, quick stats on the right ---- */
    var stats = [[String(st.items), 'MATERIALS'], [String(st.contracts), st.contracts === 1 ? 'CONTRACT' : 'CONTRACTS'], [String(st.changed), 'CHANGED']];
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
    var line3 = [d.costCode ? 'Job cost code ' + d.costCode : '', d.foreman ? 'Foreman: ' + d.foreman : '', d.completed ? 'Completed ' + P.niceDate(d.completed) : ''].filter(Boolean).join('   \u00B7   ');
    if (line3) { wrap(line3, leftW).forEach(function (ln) { doc.text(ln, M, ly); ly += 15; }); }

    stats.forEach(function (s, i) {
      var x = R - statsW + i * (bw + gap);
      fill(i === 2 && st.changed ? AMBER_BG : SOFT); doc.roundedRect(x, y, bw, bh, 5, 5, 'F');
      font('bold', 18); color(INK); doc.text(s[0], x + bw / 2, y + 24, { align: 'center' });
      font('bold', 6.5); color(MUTED); doc.text(s[1], x + bw / 2, y + 37, { align: 'center', charSpace: 0.5 });
    });

    y = Math.max(ly, y + bh) + 8;
    fill(GREEN); doc.rect(M, y, CW, 2, 'F');
    y += 20;

    /* ---- office notes for the whole job ---- */
    function notesBox(label, text) {
      font('normal', 10.5);
      var nl = wrap(text.trim(), CW - 24);
      var nh = 24 + nl.length * 14;
      need(nh + 10);
      fill(SOFT); doc.roundedRect(M, y, CW, nh, 5, 5, 'F');
      font('bold', 7.5); color(MUTED); doc.text(label, M + 12, y + 15, { charSpace: 0.6 });
      font('normal', 10.5); color(INK);
      nl.forEach(function (ln, i) { doc.text(ln, M + 12, y + 30 + i * 14); });
      y += nh + 16;
    }
    if ((d.notes || '').trim()) notesBox('NOTES', d.notes);

    /* ---- PROFIT box, then the HOURS line ---- */
    var F = P.figures(d), R8 = F.rates;
    function hrs(n) { return isNaN(n) ? '\u2014' : P.fmt(n); }
    // PROFIT: one full-width box. Left: revenue, material, labor. Right: the two overhead options.
    var left = [['Revenue (Contracts)', P.money$(F.revenue)], ['Material Cost', P.money$(F.material)],
                ['Direct Labor (' + hrs(F.sageHours) + ' h \u00D7 $' + R8.labor.toFixed(2) + ')', P.money$(F.labor)]];
    var opts = [['OVERHEAD EXCL. TAX & EQUIP. ($' + R8.ohLow.toFixed(2) + '/H)', F.ohLow, F.profitLow, F.pctLow],
                ['OVERHEAD INCL. TAX & EQUIP. ($' + R8.ohHigh.toFixed(2) + '/H)', F.ohHigh, F.profitHigh, F.pctHigh]];
    var boxH = 82;
    need(boxH + 12 + 70);
    fill(SOFT); doc.roundedRect(M, y, CW, boxH, 5, 5, 'F');
    font('bold', 8); color(GREEN); doc.text('PROFIT', M + 10, y + 14, { charSpace: 0.8 });
    var lw = CW * 0.40, ow = (CW - lw - 30) / 2;
    left.forEach(function (row, k) {
      var ry = y + 32 + k * 15;
      font('normal', 8.5); color(MUTED); doc.text(row[0], M + 10, ry);
      font('normal', 9.5); color(INK); doc.text(row[1], M + lw, ry, { align: 'right' });
    });
    opts.forEach(function (o, i) {
      var ox = M + lw + 15 + i * (ow + 10);
      fill([255, 255, 255]); doc.roundedRect(ox, y + 22, ow, 52, 4, 4, 'F');
      font('bold', 6); color(MUTED); doc.text(wrap(o[0], ow - 12)[0], ox + 6, y + 33, { charSpace: 0.3 });
      font('normal', 8.5); color(MUTED); doc.text('Overhead', ox + 6, y + 48);
      font('normal', 9.5); color(INK); doc.text(P.money$(o[1]), ox + ow - 6, y + 48, { align: 'right' });
      font('bold', 8.5); color(INK); doc.text('Profit', ox + 6, y + 65);
      font('bold', 10); doc.text(P.money$(o[2]) + '  ' + P.pct(o[3]), ox + ow - 6, y + 65, { align: 'right' });
    });
    y += boxH + 12;
    // HOURS line: Contract · Sage · Contract − Sage · Billed · Contract − Billed
    font('bold', 8); color(GREEN); doc.text('HOURS', M, y + 8, { charSpace: 0.8 });
    y += 14;
    var hcells = [['CONTRACT HOURS', hrs(F.contractHours)], ['SAGE HOURS', hrs(F.sageHours)], ['CONTRACT \u2013 SAGE', hrs(F.contractMinusSage)],
                  ['BILLED HOURS', hrs(F.billedHours)], ['CONTRACT \u2013 BILLED', hrs(F.contractMinusBilled)]];
    var nC = hcells.length, cw5 = (CW - (nC - 1) * 6) / nC;
    hcells.forEach(function (c, i) {
      var cx = M + i * (cw5 + 6);
      stroke(LINE); doc.setLineWidth(0.8); doc.roundedRect(cx, y, cw5, 36, 4, 4, 'S');
      font('bold', 6); color(MUTED); doc.text(c[0], cx + cw5 / 2, y + 12, { align: 'center', charSpace: 0.3 });
      font('bold', 12); color(INK); doc.text(c[1], cx + cw5 / 2, y + 28, { align: 'center' });
    });
    y += 36 + 16;

    /* ---- one block per section: heading bar, table, notes ---- */
    var BQ = R - 8, AQ = R - 64, CQ = R - 122, CCX = R - 200, UX = R - 272, DW = UX - M - 16, ROW = 20, sage = meta && meta.sage;
    function rowLines(m) { return wrap(m.d || '(no name)', DW); }
    function rowNote(m) {
      var ch = P.change(m);
      var note = ch === 'added' ? 'Not on contract' : ch === 'removed' ? 'Not used' : ch === 'more' ? 'More than contract' : ch === 'less' ? 'Less than contract' : '';
      if (!P.inSage(sage, m)) note = (note ? note + '  \u00B7  ' : '') + 'Not in Sage list';
      return note;
    }
    function lineNote(m) { font('italic', 9.5); return (m.n || '').trim() ? wrap('Note: ' + m.n.trim(), CW - 24) : []; }
    function rowH(m) { var ln = lineNote(m); font('normal', 11); return Math.max(ROW, 8 + rowLines(m).length * 13 + (rowNote(m) ? 11 : 0)) + (ln.length ? ln.length * 12 + 2 : 0); }
    function tableHead(qtyLabel1, qtyLabel2) {
      font('bold', 7.5); color(MUTED);
      doc.text('MATERIAL', M + 8, y + 11, { charSpace: 0.6 });
      doc.text('UNIT', UX, y + 11, { charSpace: 0.6 });
      doc.text('PART #', CCX, y + 11, { charSpace: 0.6 });
      doc.text(qtyLabel1, CQ, y + 11, { align: 'right', charSpace: 0.6 });
      doc.text('ACTUAL', AQ, y + 11, { align: 'right', charSpace: 0.6 });
      doc.text(qtyLabel2, BQ, y + 11, { align: 'right', charSpace: 0.6 });
      y += 16;
    }
    function sectionBar(n, title, sub, cont) {
      fill(SOFT); doc.roundedRect(M, y, CW, 28, 5, 5, 'F');
      fill(GREEN); doc.circle(M + 16, y + 14, 8, 'F');
      font('bold', 9); doc.setTextColor(255, 255, 255); doc.text(String(n), M + 16, y + 17.2, { align: 'center' });
      font('bold', 11.5); color(INK);
      var tl = wrap(title + (cont ? '  (continued)' : ''), CW - 150)[0];
      doc.text(tl, M + 32, y + 18);
      font('normal', 9); color(MUTED); doc.text(sub, R - 10, y + 18, { align: 'right' });
      y += 34;
    }
    var sections = (d.sections || []).filter(function (sec) { return P.cleanSectionItems(sec).length || (sec.notes || '').trim() || sec.contract; });
    if (!sections.length) { font('italic', 10); color(MUTED); doc.text('No materials listed.', M + 8, y + 14); y += 26; }
    sections.forEach(function (sec, si) {
      var items = P.sortItems(P.cleanSectionItems(sec), sage);
      var title = P.sectionTitle(sec);
      var changed = items.filter(function (m) { return P.change(m) !== 'same'; }).length;
      var sub = items.length + (items.length === 1 ? ' material' : ' materials') + (changed ? '  \u00B7  ' + changed + ' changed' : '');
      var notesH = (sec.notes || '').trim() ? 24 + wrap(sec.notes.trim(), CW - 24).length * 14 + 16 : 0;
      var full = 34 + 16 + items.reduce(function (a, m) { return a + rowH(m); }, 0) + (items.length ? 0 : 26) + notesH + 12;
      // a section moves whole to the next page when it fits on one page
      if (y + full > BOTTOM && full <= BOTTOM - TOP) newPage();
      else need(34 + 16 + ROW * 2);
      sectionBar(si + 1, title, sub, false);
      tableHead('CONTRACT', 'BILLED');
      if (!items.length) { font('italic', 10); color(MUTED); doc.text('No materials in this section.', M + 8, y + 14); y += 26; }
      var lastPc = null;
      items.forEach(function (m, k) {
        var ch = P.change(m), note = rowNote(m), dl = rowLines(m), rh = rowH(m);
        var pc = sage ? (P.partClass(sage, m) || (P.inSage(sage, m) ? 'Other' : 'Not in Sage list')) : null;
        if (y + rh + (pc !== lastPc ? 16 : 0) > BOTTOM) { newPage(); sectionBar(si + 1, title, sub, true); tableHead('CONTRACT', 'BILLED'); lastPc = null; }
        if (pc && pc !== lastPc) {
          font('bold', 7.5); color(GREEN);
          doc.text((/^\d/.test(pc) ? 'PART CLASS ' + pc : pc.toUpperCase()), M + 8, y + 11, { charSpace: 0.6 });
          y += 16; lastPc = pc;
        }
        if (note) { fill(AMBER_BG); doc.rect(M, y, CW, rh, 'F'); }
        else if (k % 2 === 1) { fill(SOFT); doc.rect(M, y, CW, rh, 'F'); }
        font('normal', 11); color(INK); dl.forEach(function (ln, j) { doc.text(ln, M + 8, y + 14 + j * 13); });
        if (note) { font('bold', 7.5); color(AMBER); doc.text(note.toUpperCase(), M + 8, y + 14 + dl.length * 13 - 1, { charSpace: 0.4 }); }
        var ln = lineNote(m);
        if (ln.length) { var ny = y + rh - ln.length * 12 - 4; font('italic', 9.5); color(INK); ln.forEach(function (t2, j) { doc.text(t2, M + 16, ny + 9 + j * 12); }); }
        font('normal', 10.5); color(MUTED); doc.text(wrap(m.u || '', CCX - UX - 8)[0] || '', UX, y + 14);
        doc.text(String(m.pn || ''), CCX, y + 14);
        doc.text(isNaN(P.num(m.cq)) ? '\u2014' : String(m.cq), CQ, y + 14, { align: 'right' });
        var aOff = !isNaN(P.num(m.a)) && !isNaN(P.num(m.cq)) && P.num(m.a) !== P.num(m.cq);
        color(aOff ? AMBER : MUTED); doc.text(isNaN(P.num(m.a)) ? '\u2014' : String(m.a), AQ, y + 14, { align: 'right' });
        font('bold', 11); color(ch === 'same' ? INK : AMBER); doc.text(String(m.q === '' || m.q == null ? '\u2014' : m.q), BQ, y + 14, { align: 'right' });
        y += rh;
        stroke(LINE); doc.setLineWidth(0.5); doc.line(M, y, R, y);
      });
      y += 10;
      if ((sec.notes || '').trim()) notesBox('NOTES  \u00B7  ' + title.toUpperCase().slice(0, 60), sec.notes);
      y += 8;
    });

    /* ---- totals across all sections (only when there is more than one) ---- */
    var withItems = sections.filter(function (sec) { return P.cleanSectionItems(sec).length; });
    if (withItems.length > 1) {
      var tot = {}, order = [];
      P.cleanItems(d).forEach(function (m) {
        var k = [(m.d || '').trim().toLowerCase(), (m.u || '').trim().toLowerCase(), String(m.pn || '').trim()].join('|');
        if (!tot[k]) { tot[k] = { d: m.d, u: m.u, pn: m.pn, q: 0, cq: 0, hasCq: false, a: 0, hasA: false }; order.push(k); }
        var q = P.num(m.q), cq = P.num(m.cq), aq = P.num(m.a);
        if (!isNaN(aq)) { tot[k].a += aq; tot[k].hasA = true; }
        if (!isNaN(q)) tot[k].q += q;
        if (!isNaN(cq)) { tot[k].cq += cq; tot[k].hasCq = true; }
      });
      order = P.sortItems(order.map(function (k) { var o = tot[k]; o._k = k; return o; }), sage).map(function (o) { return o._k; });
      need(40 + ROW * 3);
      y += 6;
      font('bold', 10); color(GREEN); doc.text('MATERIAL TOTALS  (ALL SECTIONS)', M, y + 10, { charSpace: 0.8 });
      y += 16; fill(GREEN); doc.rect(M, y, CW, 1.5, 'F'); y += 4;
      tableHead('CONTRACT', 'BILLED');
      order.forEach(function (k, n) {
        var m = tot[k]; font('normal', 11);
        var dl = wrap(m.d || '', DW), rh = Math.max(ROW, 8 + dl.length * 13);
        if (y + rh > BOTTOM) { newPage(); font('bold', 10); color(GREEN); doc.text('MATERIAL TOTALS  (CONTINUED)', M, y + 10, { charSpace: 0.8 }); y += 20; tableHead('CONTRACT', 'BILLED'); }
        if (n % 2 === 1) { fill(SOFT); doc.rect(M, y, CW, rh, 'F'); }
        font('normal', 11); color(INK); dl.forEach(function (ln, j) { doc.text(ln, M + 8, y + 14 + j * 13); });
        font('normal', 10.5); color(MUTED); doc.text(wrap(m.u || '', CCX - UX - 8)[0] || '', UX, y + 14);
        doc.text(String(m.pn || ''), CCX, y + 14);
        doc.text(m.hasCq ? P.fmt(m.cq) : '\u2014', CQ, y + 14, { align: 'right' });
        doc.text(m.hasA ? P.fmt(m.a) : '\u2014', AQ, y + 14, { align: 'right' });
        font('bold', 11); color(INK); doc.text(P.fmt(m.q), BQ, y + 14, { align: 'right' });
        y += rh; stroke(LINE); doc.setLineWidth(0.5); doc.line(M, y, R, y);
      });
    }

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
  /* Forget the saved sign-in (so Allow starts fresh) */
  P.clearAuth = function (t) { var api = t.getRestApi(); return Promise.resolve(api.clearToken ? api.clearToken() : null).catch(function () {}); };
  /* Check the saved sign-in really works with this Power-Up's API key */
  P.checkAuth = function (t) {
    return t.getRestApi().getToken().then(function (token) {
      if (!token) throw notAuth('Trello did not return a sign-in. If a pop-up was blocked, allow pop-ups for trello.com and try again.');
      return fetch('https://api.trello.com/1/members/me?fields=username&key=' + encodeURIComponent(CFG.appKey) + '&token=' + encodeURIComponent(token))
        .then(function (res) { if (!res.ok) return authFail(res, 'Checking your sign-in'); return res.json(); });
    });
  };
  /* why = what Trello said, shown in the yellow bar so a stuck sign-in can be diagnosed */
  function notAuth(why) { var e = new Error('NOT_AUTHORIZED'); e.code = 'NOT_AUTHORIZED'; e.why = why || ''; return e; }
  function authFail(res, what) {
    return res.text().catch(function () { return ''; }).then(function (txt) { throw notAuth(what + ': Trello answered ' + res.status + (txt ? ' \u201C' + String(txt).slice(0, 120) + '\u201D' : '')); });
  }
  function rest(t) {
    return Promise.all([t.getRestApi().getToken(), t.card('id')]).then(function (r) {
      if (!r[0]) throw notAuth('No Trello sign-in is saved in this browser yet.');
      return { token: r[0], cardId: r[1].id, auth: 'key=' + encodeURIComponent(CFG.appKey) + '&token=' + encodeURIComponent(r[0]) };
    });
  }

  /* ---------- Copy of the sheet in the card description (link that opens it on a phone) ---------- */
  P.summaryMarkdown = function (d, cardId, withData) {
    // the link in the card description reads "Red Folder" (an older config.js may still say "Swing Job Billing Sheet")
    var text = CFG.phoneLinkText && CFG.phoneLinkText !== 'Swing Job Billing Sheet' ? CFG.phoneLinkText : 'Red Folder';
    return '[' + text + '](' + P.phoneUrl(cardId, withData ? P.encodeSheet(d) : '') + ')';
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

  /* ---------- Trello comments on the card (the Messages tab) ---------- */
  P.listComments = function (t) {
    return rest(t).then(function (c) {
      return fetch('https://api.trello.com/1/cards/' + c.cardId + '/actions?filter=commentCard&limit=200&fields=data,date,idMemberCreator&memberCreator_fields=fullName,initials,username&' + c.auth)
        .then(function (res) {
          if (res.status === 401) return authFail(res, 'Reading the comments');
          if (!res.ok) throw new Error('Could not read the comments (' + res.status + ')');
          return res.json();
        })
        .then(function (list) {
          return (list || []).map(function (a) {
            var m = a.memberCreator || {};
            return { id: a.id, date: a.date, text: (a.data && a.data.text) || '', name: m.fullName || m.username || 'Someone', initials: m.initials || '', username: m.username || '' };
          }).reverse();   // oldest first, like a chat
        });
    });
  };
  P.postComment = function (t, text) {
    return rest(t).then(function (c) {
      var body = new URLSearchParams(); body.append('text', text);
      return fetch('https://api.trello.com/1/cards/' + c.cardId + '/actions/comments?' + c.auth, { method: 'POST', body: body })
        .then(function (res) {
          if (res.status === 401) return authFail(res, 'Posting the comment');
          if (!res.ok) return res.text().then(function (m) { throw new Error('Trello refused the comment: ' + m); });
          return res.json();
        });
    });
  };
  /* Photos for a comment: shrink big phone photos, then attach them to the card.
     The comment then shows them inline, the same way Trello does for pasted images. */
  P.shrinkPhoto = function (file, maxSide) {
    maxSide = maxSide || 2400;
    if (!/^image\/(jpeg|png|webp)$/i.test(file.type || '')) return Promise.resolve(file);   // e.g. HEIC: upload as is
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, maxSide / Math.max(w, h));
        if (k === 1 && file.size < 2500000) { URL.revokeObjectURL(url); resolve(file); return; }
        var c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) {
          if (!b) { resolve(file); return; }
          var name = (file.name || 'photo').replace(/\.[a-z0-9]+$/i, '') + '.jpg';
          try { resolve(new File([b], name, { type: 'image/jpeg' })); } catch (e) { b.name = name; resolve(b); }
        }, 'image/jpeg', 0.85);
      };
      img.onerror = function () { URL.revokeObjectURL(url); resolve(file); };
      img.src = url;
    });
  };
  P.uploadPhoto = function (t, file) {
    return P.shrinkPhoto(file).then(function (f) {
      // read the photo fully first, so the upload always carries the whole file
      return Promise.all([rest(t), f.arrayBuffer()]).then(function (r) {
        var c = r[0], name = f.name || file.name || 'photo.jpg';
        f = new Blob([r[1]], { type: f.type || 'image/jpeg' });
        var fd = new FormData();
        fd.append('key', CFG.appKey); fd.append('token', c.token);
        fd.append('name', name); fd.append('setCover', 'false');
        fd.append('file', f, name);
        return fetch('https://api.trello.com/1/cards/' + c.cardId + '/attachments', { method: 'POST', body: fd })
          .then(function (res) {
            if (res.status === 401) return authFail(res, 'Attaching a photo');
            if (!res.ok) return res.text().then(function (m) { throw new Error('Trello refused the photo ' + name + ': ' + m); });
            return res.json();
          });
      });
    });
  };
  /* Comment text for photos: one Markdown image per line, as Trello writes it */
  P.photoMarkdown = function (atts) {
    return atts.map(function (a) { return '![' + String(a.name || 'photo').replace(/[\[\]]/g, '') + '](' + a.url + ')'; }).join('\n');
  };

  /* People on this card's board, for @mentions */
  P.boardMembers = function (t) {
    return rest(t).then(function (c) {
      return fetch('https://api.trello.com/1/cards/' + c.cardId + '?fields=idBoard&' + c.auth).then(function (r) { return r.json(); })
        .then(function (card) { return fetch('https://api.trello.com/1/boards/' + card.idBoard + '/members?fields=fullName,username&' + c.auth); })
        .then(function (r) { return r.ok ? r.json() : []; })
        .then(function (list) { return (list || []).filter(function (m) { return m.username; }).sort(function (a, b) { return (a.fullName || '') < (b.fullName || '') ? -1 : 1; }); });
    }).catch(function () { return []; });
  };

  /* ---------- Sage hours for the job, from Coda's Crew Work Log (through the relay; read only) ---------- */
  P.sageHoursFromCoda = function (t, jobNumber) {
    if (!CFG.contractProxy) return Promise.reject(new Error('The relay address isn\u2019t set in config.js.'));
    var job = String(jobNumber || '').replace(/[^0-9]/g, '');
    if (!job) return Promise.reject(new Error('This card has no job number.'));
    return rest(t).then(function (c) {
      return fetch(CFG.contractProxy, { method: 'POST', headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ action: 'hours', key: CFG.appKey, token: c.token, card: c.cardId, jobNumber: job }) });
    }).then(function (res) {
      return res.json().catch(function () { return { ok: false, error: 'The relay doesn\u2019t have the Coda hours code yet (it answered ' + res.status + '). Paste the new worker code into Cloudflare.' }; });
    }).then(function (out) {
      if (!out.ok) throw new Error(out.error || 'Coda hours failed');
      return out;
    });
  };

  P.materialsFromCoda = function (t, jobNumber) {
    if (!CFG.contractProxy) return Promise.reject(new Error('The relay address isn\u2019t set in config.js.'));
    var job = String(jobNumber || '').replace(/[^0-9]/g, '');
    if (!job) return Promise.reject(new Error('This card has no job number.'));
    return rest(t).then(function (c) {
      return fetch(CFG.contractProxy, { method: 'POST', headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ action: 'materials', key: CFG.appKey, token: c.token, card: c.cardId, jobNumber: job }) });
    }).then(function (res) {
      return res.json().catch(function () { return { ok: false, error: 'The relay doesn\u2019t have the Coda materials code yet (it answered ' + res.status + '). Paste the new worker code into Cloudflare.' }; });
    }).then(function (out) {
      if (!out.ok) throw new Error(out.error || 'Coda materials failed');
      return out;
    });
  };

  /* ---------- Save the PDF to Google Drive (through the relay) ---------- */
  P.saveToDrive = function (t, blob, filename, d) {
    if (!CFG.contractProxy) return Promise.reject(new Error('The relay address isn\u2019t set in config.js.'));
    return Promise.all([rest(t), blob.arrayBuffer()]).then(function (r) {
      var c = r[0], bytes = new Uint8Array(r[1]), bin = '';
      for (var i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return fetch(CFG.contractProxy, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({
        action: 'drive', key: CFG.appKey, token: c.token, card: c.cardId,
        jobNumber: d.job || '', customer: d.customer || '', year: d.year || '', fileName: filename, pdf: btoa(bin)
      }) });
    }).then(function (res) {
      return res.json().catch(function () { return { ok: false, error: 'The relay answered ' + res.status }; });
    }).then(function (out) {
      if (!out.ok) throw new Error(out.error || 'Drive save failed');
      return out;
    });
  };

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
          if (res.status === 401) return authFail(res, 'Attaching the billing PDF');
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
          if (res.status === 401) return authFail(res, 'Listing the files on this card');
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
      .then(function (lines) { return { lines: lines, found: SwingContract.parse(lines, CFG), total: SwingContract.contractTotal(lines) }; });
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
