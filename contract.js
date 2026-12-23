/* Reads the contract PDF attached to a card and suggests material lines for the billing sheet.
   Works in the browser (window.SwingContract) and in Node for testing (module.exports). */
(function (root) {
  'use strict';
  var C = {};

  /* ---------- turning contract text into material lines ---------- */
  var QTY = '(\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?|\\.\\d+)';

  function esc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function unitIndex(cfg) {
    var words = [], map = {};
    var uw = (cfg && cfg.unitWords) || {};
    Object.keys(uw).forEach(function (unit) {
      (uw[unit] || []).concat([unit.toLowerCase()]).forEach(function (w) {
        var k = norm(w); if (!k || map[k]) return; map[k] = unit; words.push(k);
      });
    });
    words.sort(function (a, b) { return b.length - a.length; });
    // allow "cu. yd." and "sq.ft" style spellings: dots and spaces are optional inside a word
    var alt = words.map(function (w) { return w.split('').map(function (ch) { return ch === ' ' ? '[\\s.]*' : esc(ch) + '\\.?'; }).join(''); }).join('|');
    return { map: map, src: alt ? '(' + alt + ')' : '(?!x)x' };
  }
  function norm(w) { return String(w || '').toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim(); }
  function unitOf(idx, w) { return idx.map[norm(w)] || idx.map[norm(w).replace(/\s/g, '')] || ''; }

  function qtyNum(s) {
    s = String(s || '').replace(/,/g, '').trim();
    var mixed = s.match(/^(\d+)\s+(\d+)\/(\d+)$/); if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
    var frac = s.match(/^(\d+)\/(\d+)$/); if (frac) return Number(frac[1]) / Number(frac[2]);
    return Number(s);
  }
  function tidyQty(s) { return String(s || '').replace(/,/g, '').replace(/\s+/g, ' ').trim().replace(/^(\d+)\.0+$/, '$1').replace(/^(\d+\.\d*?)0+$/, '$1'); }
  function tidyDesc(s) {
    s = String(s || '').replace(/\s+/g, ' ').replace(/^[\s\-\u2013\u2014:;,.\u2022*\u00B7|]+|[\s\-\u2013\u2014:;,.|(]+$/g, '').replace(/^of\s+/i, '').trim();
    s = s.replace(/\(\s*\)$/, '').trim();
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
  }

  var PRICE = /\$\s?[\d,]+(?:\.\d{1,2})?/g;
  var ADDRESS = /^\d+\s+[A-Za-z0-9.' ]+\b(drive|dr|road|rd|street|st|avenue|ave|lane|ln|court|ct|boulevard|blvd|way|place|pl|terrace|ter|circle|cir|parkway|pkwy|trail|trl|highway|hwy)\.?$/i;
  var PHONE = /\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/;
  var DATE = /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}\b/i;

  /* lines: array of strings; cells inside a line are separated by tabs (wide gaps in the PDF) */
  C.parse = function (lines, cfg) {
    var idx = unitIndex(cfg);
    var U = idx.src;
    var ignore = ((cfg && cfg.ignoreWords) || []).map(function (w) { return new RegExp('(^|[^a-z])' + esc(w.toLowerCase()) + '([^a-z]|$)', 'i'); });
    var reA = new RegExp('^' + QTY + '\\s*' + U + '(?![a-z])\\s*(?:of\\s+)?(.+)$', 'i');                 // 18 yd bark
    var reB = new RegExp('^(.+?)[\\s:,(\\-\u2013]+' + QTY + '\\s*' + U + '(?![a-z])\\)?$', 'i');             // Promix 1 bag
    var reMid = new RegExp('(?:^|\\s)' + QTY + '\\s*' + U + '(?![a-z])\\s+(?:of\\s+)?([a-z].+)$', 'i'); // Install 18 yards of mulch
    var reQ = new RegExp('^' + QTY + '\\s*[x\u00D7]?\\s+([a-z].+)$', 'i');                                  // 12 Boxwood
    var reQ2 = new RegExp('^([a-z].+?)\\s*[x\u00D7(:-]\\s*' + QTY + '\\)?$', 'i');                         // Boxwood x 12
    var qtyOnly = new RegExp('^' + QTY + '$');
    var unitOnly = new RegExp('^' + U + '$', 'i');
    var qtyUnit = new RegExp('^' + QTY + '\\s*' + U + '$', 'i');

    var out = [], seen = {};
    function add(q, u, d, raw, sure) {
      d = tidyDesc(d); q = tidyQty(q);
      var n = qtyNum(q);
      if (!d || !/[a-z]/i.test(d) || d.length > 90 || isNaN(n) || n <= 0 || n >= 100000) return false;
      if (unitOf(idx, d)) return false;                       // the "description" is just a unit word
      if (ADDRESS.test((q + ' ' + d).trim())) return false;
      // identical lines are kept: the same material can appear in several sections of one contract
      out.push({ q: q, u: u, d: d, raw: raw, sure: !!sure });
      return true;
    }

    (lines || []).forEach(function (rawLine) {
      var raw = String(rawLine || '').replace(/\s+$/, '');
      var flat = raw.replace(/\t+/g, '  ').replace(/\s+/g, ' ').trim();
      if (!flat || flat.length < 3) return;
      if (ignore.some(function (r) { return r.test(flat); })) return;
      if (PHONE.test(flat) || DATE.test(flat) || /@/.test(flat) || /^page\s+\d/i.test(flat)) return;
      if (ADDRESS.test(flat)) return;

      // 1) table rows: separate cells for qty, unit and description
      var cells = raw.split(/\t+/).map(function (c) { return c.replace(PRICE, '').replace(/\s+/g, ' ').trim(); })
        .filter(function (c) { return c && !/^[\s$.,\-\u2013]*$/.test(c); });
      if (cells.length >= 2) {
        var q = '', u = '', d = '', texts = [];
        cells.forEach(function (c) {
          var m;
          if (!q && (m = c.match(qtyUnit))) { q = m[1]; u = unitOf(idx, m[2]); return; }
          if (!q && qtyOnly.test(c)) { q = c; return; }
          if (!u && unitOnly.test(c)) { u = unitOf(idx, c); return; }
          if (/[a-z]/i.test(c)) texts.push(c);
        });
        texts.forEach(function (c) { if (c.length > d.length) d = c; });
        // Contract tables: Qty | Material | Unit. A short last word that isn't a known unit is still the unit (kept as written).
        if (q && !u && texts.length >= 2) {
          var last = texts[texts.length - 1];
          if (last !== d && last.length <= 14 && last.split(' ').length <= 2) { u = unitOf(idx, last) || last; texts.pop(); d = ''; texts.forEach(function (c) { if (c.length > d.length) d = c; }); }
        }
        if (q && d && !reA.test(d) && !reB.test(d)) { if (add(q, u, d, flat, !!u)) return; }
      }

      // 2) one line of text
      var s = flat.replace(PRICE, ' ').replace(/\s+/g, ' ').trim();
      var numbered = s.replace(/^\(?\d{1,2}[.)]\s+(?=\D)/, '');   // "1. 18 yd bark" → "18 yd bark"
      var tries = numbered !== s ? [numbered, s] : [s];
      for (var i = 0; i < tries.length; i++) {
        var t = tries[i].replace(/^[\u2022*\u00B7\-\u2013]\s*/, ''), m;
        if ((m = t.match(reA)) && add(m[1], unitOf(idx, m[2]), m[3], flat, true)) return;
        if ((m = t.match(reB)) && add(m[2], unitOf(idx, m[3]), m[1], flat, true)) return;
        if ((m = t.match(reMid)) && add(m[1], unitOf(idx, m[2]), m[3], flat, true)) return;
      }
      for (var j = 0; j < tries.length; j++) {
        var t2 = tries[j].replace(/^[\u2022*\u00B7\-\u2013]\s*/, ''), m2;
        if ((m2 = t2.match(reQ)) && m2[2].split(' ').length <= 8 && add(m2[1], '', m2[2], flat, false)) return;
        if ((m2 = t2.match(reQ2)) && m2[1].split(' ').length <= 8 && add(m2[2], '', m2[1], flat, false)) return;
      }
    });
    return out;
  };

  C.unitOf = function (cfg, w) { return unitOf(unitIndex(cfg), w); };

  /* The contract's total in dollars ("Contract Total: $10,331.00"), or null if the PDF has none */
  C.contractTotal = function (lines) {
    var total = null;
    (lines || []).forEach(function (ln) {
      var m = String(ln).replace(/\t+/g, ' ').match(/contract\s+total\s*:?\s*\$\s*([\d,]+(?:\.\d{1,2})?)/i);
      if (m) total = Number(m[1].replace(/,/g, ''));
    });
    return total;
  };


  /* ---------- reading the PDF (pdf.js) into lines ---------- */
  C.linesFromTextContent = function (items) {
    var rows = [];
    (items || []).forEach(function (it) {
      if (!it.str || !it.str.trim()) return;
      var x = it.transform[4], y = it.transform[5], h = Math.abs(it.transform[3]) || 10;
      var row = null;
      for (var i = 0; i < rows.length; i++) { if (Math.abs(rows[i].y - y) <= Math.max(2, h * 0.35)) { row = rows[i]; break; } }
      if (!row) { row = { y: y, h: h, parts: [] }; rows.push(row); }
      row.parts.push({ x: x, w: it.width || 0, s: it.str, h: h });
    });
    rows.sort(function (a, b) { return b.y - a.y; });
    return rows.map(function (r) {
      r.parts.sort(function (a, b) { return a.x - b.x; });
      var out = '', end = null;
      r.parts.forEach(function (p) {
        if (end !== null) {
          var gap = p.x - end;
          if (gap > p.h * 1.6) out += '\t';                  // wide gap: a new column
          else if (gap > p.h * 0.15 && !/\s$/.test(out) && !/^\s/.test(p.s)) out += ' ';
        }
        out += p.s; end = p.x + p.w;
      });
      return out.replace(/ +/g, ' ').trim();
    }).filter(Boolean);
  };

  C.pdfLines = function (data) {
    var lib = root.pdfjsLib;
    if (!lib) return Promise.reject(new Error('The PDF reader did not load.'));
    return lib.getDocument({ data: data, isEvalSupported: false }).promise.then(function (pdf) {
      var pages = [];
      for (var p = 1; p <= pdf.numPages; p++) pages.push(p);
      return Promise.all(pages.map(function (n) {
        return pdf.getPage(n).then(function (pg) { return pg.getTextContent(); })
          .then(function (tc) { return C.linesFromTextContent(tc.items); });
      })).then(function (all) { return [].concat.apply([], all); });
    });
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = C;
  else root.SwingContract = C;
})(typeof window !== 'undefined' ? window : globalThis);
