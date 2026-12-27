/* CSV Tools - 100% client-side. Files never leave the browser. No dependencies. */
(function (global) {
  'use strict';

  function detectDelimiter(text) {
    var firstLine = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)[0] || '';
    var candidates = [',', ';', '\t', '|'];
    var best = ',', bestCount = -1, inQ = false, counts = { ',': 0, ';': 0, '\t': 0, '|': 0 };
    for (var i = 0; i < firstLine.length; i++) {
      var c = firstLine[i];
      if (c === '"') inQ = !inQ;
      else if (!inQ && counts.hasOwnProperty(c)) counts[c]++;
    }
    candidates.forEach(function (d) { if (counts[d] > bestCount) { bestCount = counts[d]; best = d; } });
    return best;
  }

  function parseCSV(text, delimiter) {
    var hadBOM = text.charCodeAt(0) === 0xFEFF;
    if (hadBOM) text = text.slice(1);
    var delim = delimiter || detectDelimiter(text);
    var rows = [], row = [], field = '', inQuotes = false, i, c, next;
    for (i = 0; i < text.length; i++) {
      c = text[i]; next = text[i + 1];
      if (inQuotes) {
        if (c === '"' && next === '"') { field += '"'; i++; }
        else if (c === '"') inQuotes = false;
        else field += c;
      } else if (c === '"' && field.trim() === '') {
        inQuotes = true; field = ''; // discard spaces before the opening quote
      } else if (c === delim) {
        row.push(field); field = '';
      } else if (c === '\r' || c === '\n') {
        if (c === '\r' && next === '\n') i++;
        row.push(field); field = ''; rows.push(row); row = [];
      } else field += c;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return { rows: rows, delimiter: delim, hadBOM: hadBOM, unclosedQuote: inQuotes };
  }

  function escapeField(v, delim) {
    v = v == null ? '' : String(v);
    if (v.indexOf(delim) >= 0 || v.indexOf('"') >= 0 || /[\r\n]/.test(v)) return '"' + v.replace(/"/g, '""') + '"';
    return v;
  }
  function stringifyCSV(rows, delim) {
    delim = delim || ',';
    return rows.map(function (r) { return r.map(function (v) { return escapeField(v, delim); }).join(delim); }).join('\r\n') + '\r\n';
  }

  var ALIASES = {
    sku: ['sku', 'variant sku', 'product sku', 'item sku'],
    title: ['title', 'product title', 'name', 'product name'],
    price: ['price', 'variant price', 'unit price', 'sale price', 'retail price'],
    inventory: ['inventory quantity', 'variant inventory qty', 'inventory', 'stock', 'quantity', 'qty', 'inventory qty'],
    handle: ['url handle', 'handle', 'slug']
  };
  function mapColumns(headers) {
    var norm = headers.map(function (h) { return String(h || '').trim().toLowerCase(); });
    var map = {};
    Object.keys(ALIASES).forEach(function (key) {
      map[key] = -1;
      for (var i = 0; i < norm.length; i++) if (ALIASES[key].indexOf(norm[i]) >= 0) { map[key] = i; break; }
    });
    return map;
  }
  function parsePrice(v) {
    if (v == null) return NaN;
    var s = String(v).trim().replace(/[$€£¥\s]/g, '');
    if (s === '') return NaN;
    if (s.indexOf(',') >= 0 && s.indexOf('.') >= 0) {
      // Last separator is the decimal point: 1.299,50 (EU) vs 1,299.50 (US)
      if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
      else s = s.replace(/,/g, '');
    } else if (/,\d{1,2}$/.test(s)) {
      s = s.replace(',', '.'); // decimal comma: 12,99 -> 12.99 (never 1299)
    } else {
      s = s.replace(/,/g, ''); // thousands comma: 1,299 -> 1299
    }
    return Number(s);
  }
  // "12,500" is ambiguous: thousands comma (12500) or 3-decimal comma (12.500,
  // common in KWD/BHD/OMR). Never silently rewrite it; flag for a human.
  function isAmbiguousPrice(v) {
    var s = String(v == null ? '' : v).trim().replace(/[$€£¥\s]/g, '');
    return /^-?\d{1,3},\d{3}$/.test(s);
  }

  function analyze(parsed) {
    var rows = parsed.rows, issues = [];
    function add(sev, row, col, msg) { issues.push({ severity: sev, row: row, column: col, message: msg }); }
    if (!rows.length) { add('error', 0, '', 'File is empty.'); return { issues: issues, headers: [], dataRows: 0, columns: {} }; }
    var headers = rows[0], cols = mapColumns(headers), data = rows.slice(1);
    if (parsed.hadBOM) add('info', 1, '', 'UTF-8 BOM found at start of file. Some importers misread the first header; the cleaner removes it.');
    if (parsed.unclosedQuote) add('error', rows.length, '', 'Unclosed quote: a quoted field is never closed. Rows after it may be merged.');
    if (parsed.delimiter !== ',') add('info', 1, '', 'Delimiter detected as "' + (parsed.delimiter === '\t' ? 'TAB' : parsed.delimiter) + '", not comma. Shopify expects comma-separated UTF-8.');
    var seenHeader = Object.create(null);
    headers.forEach(function (h, i) {
      var k = String(h || '').trim().toLowerCase();
      if (!k) add('warning', 1, 'Column ' + (i + 1), 'Empty header name.');
      else if (seenHeader[k]) add('error', 1, h, 'Duplicate header "' + h + '". Importers may overwrite one column with the other.');
      seenHeader[k] = true;
      if (String(h) !== String(h).trim()) add('warning', 1, h, 'Header has leading/trailing spaces: "' + h + '". It may not match the platform template.');
    });
    ['sku', 'title', 'price'].forEach(function (k) {
      if (cols[k] < 0) add('warning', 1, k, 'No ' + k.toUpperCase() + ' column recognised (looked for: ' + ALIASES[k].join(', ') + '). Checks for it were skipped.');
    });
    var skuRows = Object.create(null), exactRows = Object.create(null), emptyRows = 0;
    data.forEach(function (r, idx) {
      var line = idx + 2;
      var joined = JSON.stringify(r);
      if (r.every(function (v) { return String(v || '').trim() === ''; })) { emptyRows++; add('warning', line, '', 'Completely empty row.'); return; }
      if (r.length !== headers.length) add('error', line, '', 'Row has ' + r.length + ' fields but header has ' + headers.length + '. A stray comma or unquoted line break is likely.');
      if (exactRows[joined]) add('warning', line, '', 'Exact duplicate of row ' + exactRows[joined] + '.');
      else exactRows[joined] = line;
      r.forEach(function (v, ci) {
        var s = String(v == null ? '' : v);
        if (s.indexOf('\uFFFD') >= 0) add('error', line, headers[ci] || '', 'Replacement character (�) found - file is probably not UTF-8. Re-save as UTF-8 before import.');
        else if (/Ã.|â€|Â /.test(s)) add('warning', line, headers[ci] || '', 'Possible mojibake (UTF-8 read as Latin-1): "' + s.slice(0, 40) + '". Check encoding.');
      });
      if (cols.sku >= 0) {
        var sku = String(r[cols.sku] || '').trim();
        if (!sku) add('error', line, headers[cols.sku], 'Missing SKU.');
        else {
          var key = sku.toUpperCase();
          if (skuRows[key]) add('error', line, headers[cols.sku], 'Duplicate SKU "' + sku + '" (first seen on row ' + skuRows[key] + ').');
          else skuRows[key] = line;
          if (sku !== String(r[cols.sku])) add('warning', line, headers[cols.sku], 'SKU has leading/trailing spaces: "' + r[cols.sku] + '". It will not match the clean SKU in your store.');
        }
      }
      if (cols.title >= 0 && !String(r[cols.title] || '').trim()) add('error', line, headers[cols.title], 'Missing product title.');
      if (cols.price >= 0) {
        var raw = String(r[cols.price] || '').trim(), p = parsePrice(raw);
        if (raw === '') add('error', line, headers[cols.price], 'Missing price.');
        else if (isNaN(p)) add('error', line, headers[cols.price], 'Price is not a number: "' + raw + '".');
        else if (p <= 0) add('error', line, headers[cols.price], 'Price is ' + p + ' - zero or negative prices import as free products.');
        else if (isAmbiguousPrice(raw)) add('warning', line, headers[cols.price], 'Ambiguous price "' + raw + '": thousands separator (' + p + ') or decimal comma with 3 decimals? The cleaner leaves it untouched - check it manually.');
        else if (/[$€£¥,]/.test(raw)) add('warning', line, headers[cols.price], 'Price contains a currency symbol or thousands separator: "' + raw + '". Many importers reject or misread it.');
      }
      if (cols.inventory >= 0) {
        var inv = String(r[cols.inventory] || '').trim();
        if (inv === '') add('warning', line, headers[cols.inventory], 'Blank inventory. On Shopify a blank inventory quantity imports as 0 and the variant shows as sold out.');
        else if (isNaN(Number(inv))) add('error', line, headers[cols.inventory], 'Inventory is not a number: "' + inv + '".');
        else if (Number(inv) < 0) add('warning', line, headers[cols.inventory], 'Negative inventory: ' + inv + '.');
      }
    });
    return { issues: issues, headers: headers, dataRows: data.length, emptyRows: emptyRows, columns: cols };
  }

  function clean(parsed, opts) {
    opts = opts || {};
    var rows = parsed.rows;
    if (!rows.length) return { rows: [], removedEmpty: 0, removedDuplicates: 0, changedCells: 0 };
    var headers = rows[0].map(function (h) { return String(h || '').trim(); });
    // Preserve columns beyond the header row instead of silently truncating data.
    var width = rows.reduce(function (m, r) { return Math.max(m, r.length); }, headers.length);
    while (headers.length < width) headers.push('');
    var cols = mapColumns(headers), changed = 0, removedEmpty = 0, removedDup = 0, seen = Object.create(null);
    var out = [headers];
    rows.slice(1).forEach(function (r) {
      var nr = [];
      for (var i = 0; i < width; i++) nr.push(r[i] == null ? '' : String(r[i]));
      if (nr.every(function (v) { return v.trim() === ''; })) { removedEmpty++; return; }
      nr = nr.map(function (v, i) {
        var nv = v.trim();
        if (i === cols.sku) nv = nv.toUpperCase();
        if (i === cols.price && !isAmbiguousPrice(nv)) { var p = parsePrice(nv); if (!isNaN(p) && nv !== '') nv = p.toFixed(2); }
        if (nv !== v) changed++;
        return nv;
      });
      if (opts.dedupeExact) {
        var k = JSON.stringify(nr);
        if (seen[k]) { removedDup++; return; }
        seen[k] = true;
      }
      out.push(nr);
    });
    return { rows: out, removedEmpty: removedEmpty, removedDuplicates: removedDup, changedCells: changed };
  }

  function findDuplicates(parsed) {
    var rows = parsed.rows, headers = rows[0] || [], cols = mapColumns(headers);
    var exact = Object.create(null), sku = Object.create(null);
    rows.slice(1).forEach(function (r, idx) {
      var line = idx + 2, k = JSON.stringify(r.map(function (v) { return String(v || '').trim(); }));
      (exact[k] = exact[k] || []).push(line);
      if (cols.sku >= 0) {
        var s = String(r[cols.sku] || '').trim().toUpperCase();
        if (s) (sku[s] = sku[s] || []).push(line);
      }
    });
    function groups(obj) { return Object.keys(obj).filter(function (k) { return obj[k].length > 1; }).map(function (k) { return { key: k, rows: obj[k] }; }); }
    return { exactGroups: groups(exact), skuGroups: groups(sku), hasSku: cols.sku >= 0 };
  }

  function csvToJson(parsed) {
    var used = Object.create(null);
    var rawHeaders = (parsed.rows[0] || []).slice();
    // Keep cells beyond the header row instead of dropping them.
    var width = parsed.rows.reduce(function (m, r) { return Math.max(m, r.length); }, rawHeaders.length);
    while (rawHeaders.length < width) rawHeaders.push('');
    var headers = rawHeaders.map(function (h, i) {
      var name = String(h || '').trim() || ('column_' + (i + 1)), unique = name, n = 2;
      while (used[unique]) unique = name + '_' + (n++);
      used[unique] = true;
      return unique;
    });
    return parsed.rows.slice(1).filter(function (r) { return r.some(function (v) { return String(v || '').trim() !== ''; }); })
      .map(function (r) { var o = {}; headers.forEach(function (h, i) { o[h] = r[i] == null ? '' : r[i]; }); return o; });
  }
  function jsonToCsv(text) {
    var data = JSON.parse(text);
    if (!Array.isArray(data)) throw new Error('JSON must be an array of objects, e.g. [{"sku":"A1","price":"9.99"}].');
    var keys = [];
    data.forEach(function (o) { if (o && typeof o === 'object') Object.keys(o).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); }); });
    var rows = [keys];
    data.forEach(function (o) { rows.push(keys.map(function (k) { var v = o ? o[k] : ''; return v == null ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v)); })); });
    return rows;
  }

  var api = { parseCSV: parseCSV, stringifyCSV: stringifyCSV, analyze: analyze, clean: clean, findDuplicates: findDuplicates, csvToJson: csvToJson, jsonToCsv: jsonToCsv, mapColumns: mapColumns, parsePrice: parsePrice, isAmbiguousPrice: isAmbiguousPrice };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.CsvTools = api;
})(typeof window !== 'undefined' ? window : this);
