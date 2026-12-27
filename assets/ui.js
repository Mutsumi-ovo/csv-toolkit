/* Shared UI wiring. Everything runs locally in the browser. */
(function () {
  'use strict';
  var T = window.CsvTools;
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function download(name, text, type) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type || 'text/csv;charset=utf-8' }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }
  var SAMPLE = 'URL handle,Title,SKU,Price,Inventory quantity\r\n' +
    'blue-mug,Blue Mug, mug-001 ,$12.99,40\r\n' +
    'blue-mug,Blue Mug,MUG-001,12.99,\r\n' +
    'red-plate,,PLATE-002,0,15\r\n' +
    'green-bowl,Green Bowl,,18.50,7\r\n' +
    'yellow-cup,Yellow Cup,CUP-003,"1,299.00",3\r\n' +
    'black-pot,Black Pot,POT-004,abc,-2\r\n';

  function readInput(cb) {
    var fileEl = $('file'), textEl = $('input');
    if (fileEl && fileEl.files && fileEl.files[0]) {
      var f = fileEl.files[0], reader = new FileReader();
      reader.onload = function () { cb(String(reader.result || ''), f.name); };
      reader.onerror = function () { showError('Could not read that file.'); };
      reader.readAsText(f, 'UTF-8');
    } else if (textEl && textEl.value.trim()) cb(textEl.value, 'pasted.csv');
    else showError('Choose a CSV file or paste CSV text first - or click "Try the sample" (fictional sample data).');
  }
  function showError(msg) { var o = $('output'); if (o) o.innerHTML = '<div class="alert error">' + esc(msg) + '</div>'; }
  function summaryCards(items) {
    return '<div class="cards">' + items.map(function (it) {
      return '<div class="card"><div class="num">' + esc(it[0]) + '</div><div class="lbl">' + esc(it[1]) + '</div></div>';
    }).join('') + '</div>';
  }
  function issuesTable(issues) {
    if (!issues.length) return '<div class="alert ok">No issues found. This file passes the basic pre-import checks.</div>';
    var rows = issues.slice(0, 500).map(function (i) {
      return '<tr><td><span class="badge ' + i.severity + '">' + i.severity + '</span></td><td>' + (i.row || '-') + '</td><td>' + esc(i.column) + '</td><td>' + esc(i.message) + '</td></tr>';
    }).join('');
    var note = issues.length > 500 ? '<p class="muted">Showing first 500 of ' + issues.length + ' issues. Download the full list below.</p>' : '';
    return note + '<div class="tablewrap"><table><thead><tr><th>Severity</th><th>Row</th><th>Column</th><th>Issue</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
  }
  function previewTable(rows, max) {
    var head = rows[0] || [], body = rows.slice(1, 1 + (max || 10));
    return '<div class="tablewrap"><table><thead><tr>' + head.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') +
      '</tr></thead><tbody>' + body.map(function (r) { return '<tr>' + head.map(function (_, i) { return '<td>' + esc(r[i]) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
  }

  var tool = document.body.getAttribute('data-tool');
  var sampleBtn = $('sample');
  if (sampleBtn) sampleBtn.addEventListener('click', function () {
    var modeEl = document.querySelector('input[name=mode]:checked');
    $('input').value = (modeEl && modeEl.value === 'json2csv')
      ? '[\n  {"handle":"blue-mug","title":"Blue Mug","sku":"MUG-001","price":"12.99"},\n  {"handle":"red-plate","title":"Red Plate","sku":"PLATE-002","price":"8.50"}\n]'
      : SAMPLE;
    if ($('file')) $('file').value = '';
    run();
  });
  var textEl0 = $('input');
  if (textEl0) textEl0.addEventListener('input', function () { var f = $('file'); if (f) f.value = ''; });

  function run() {
    if (tool === 'json') return runJson();
    readInput(function (text, name) {
      var parsed = T.parseCSV(text), out = $('output');
      if (tool === 'validator') {
        var r = T.analyze(parsed);
        var errs = r.issues.filter(function (i) { return i.severity === 'error'; }).length;
        var warns = r.issues.filter(function (i) { return i.severity === 'warning'; }).length;
        out.innerHTML = summaryCards([[r.dataRows, 'data rows'], [errs, 'errors'], [warns, 'warnings'], [r.issues.length, 'total issues']]) +
          issuesTable(r.issues) +
          '<p><button class="btn secondary" id="dl-issues">Download issue list (CSV)</button></p>';
        $('dl-issues').addEventListener('click', function () {
          download('csv-issues.csv', T.stringifyCSV([['severity', 'row', 'column', 'issue']].concat(r.issues.map(function (i) { return [i.severity, i.row, i.column, i.message]; }))));
        });
      } else if (tool === 'cleaner') {
        var dedupe = $('dedupe') && $('dedupe').checked;
        var c = T.clean(parsed, { dedupeExact: dedupe });
        var check = T.analyze(T.parseCSV(T.stringifyCSV(c.rows)));
        out.innerHTML = summaryCards([[Math.max(0, c.rows.length - 1), 'rows kept'], [c.changedCells, 'cells cleaned'], [c.removedEmpty, 'empty rows removed'], [c.removedDuplicates, 'duplicate rows removed']]) +
          '<h3>Preview (first 10 rows)</h3>' + previewTable(c.rows, 10) +
          '<p class="muted">Remaining issues after cleaning: ' + check.issues.length + ' (missing SKUs, duplicate SKUs and blank inventory are flagged, never invented - that part needs a human decision).</p>' +
          '<p><button class="btn" id="dl-clean">Download cleaned CSV (UTF-8)</button></p>';
        $('dl-clean').addEventListener('click', function () { download(name.replace(/\.csv$/i, '') + '-cleaned.csv', T.stringifyCSV(c.rows)); });
      } else if (tool === 'duplicates') {
        var d = T.findDuplicates(parsed);
        var html = summaryCards([[Math.max(0, parsed.rows.length - 1), 'data rows'], [d.skuGroups.length, 'duplicate SKU groups'], [d.exactGroups.length, 'exact duplicate row groups']]);
        if (!d.hasSku) html += '<div class="alert error">No SKU column recognised, so only exact-row duplicates were checked.</div>';
        if (d.skuGroups.length) html += '<h3>Duplicate SKUs</h3>' +
          (d.skuGroups.length > 200 ? '<p class="muted">Showing first 200 of ' + d.skuGroups.length + ' groups. Download the report below for the full list.</p>' : '') +
          '<div class="tablewrap"><table><thead><tr><th>SKU</th><th>Rows</th></tr></thead><tbody>' +
          d.skuGroups.slice(0, 200).map(function (g) { return '<tr><td>' + esc(g.key) + '</td><td>' + g.rows.join(', ') + '</td></tr>'; }).join('') + '</tbody></table></div>';
        if (d.exactGroups.length) html += '<h3>Exact duplicate rows</h3>' +
          (d.exactGroups.length > 200 ? '<p class="muted">Showing first 200 of ' + d.exactGroups.length + ' groups. Download the report below for the full list.</p>' : '') +
          '<p>' + d.exactGroups.slice(0, 200).map(function (g) { return 'Rows ' + g.rows.join(' = '); }).join('<br>') + '</p>';
        if (!d.skuGroups.length && !d.exactGroups.length) html += '<div class="alert ok">No duplicates found.</div>';
        html += '<p><button class="btn secondary" id="dl-dup">Download duplicate report (CSV)</button></p>';
        out.innerHTML = html;
        $('dl-dup').addEventListener('click', function () {
          var rows = [['type', 'key', 'rows']];
          d.skuGroups.forEach(function (g) { rows.push(['duplicate_sku', g.key, g.rows.join(' ')]); });
          d.exactGroups.forEach(function (g) { rows.push(['exact_duplicate_row', '', g.rows.join(' ')]); });
          download('duplicate-report.csv', T.stringifyCSV(rows));
        });
      }
    });
  }
  function runJson() {
    var mode = document.querySelector('input[name=mode]:checked').value, out = $('output');
    readInput(function (text, name) {
      try {
        if (mode === 'csv2json') {
          var objs = T.csvToJson(T.parseCSV(text)), json = JSON.stringify(objs, null, 2);
          if (!objs.length) { out.innerHTML = '<div class="alert error">No data rows found. Paste CSV with a header row plus at least one data row.</div>'; return; }
          out.innerHTML = summaryCards([[objs.length, 'objects'], [Object.keys(objs[0] || {}).length, 'fields']]) +
            '<pre class="code">' + esc(json.slice(0, 4000)) + (json.length > 4000 ? '\n... (truncated preview)' : '') + '</pre>' +
            '<p><button class="btn" id="dl-json">Download JSON</button></p>';
          $('dl-json').addEventListener('click', function () { download(name.replace(/\.[^.]+$/, '') + '.json', json, 'application/json;charset=utf-8'); });
        } else {
          var rows = T.jsonToCsv(text);
          if (rows.length <= 1 || !(rows[0] || []).length) { out.innerHTML = '<div class="alert error">No objects found. Paste a JSON array of objects, e.g. [{"sku":"A1","price":"9.99"}].</div>'; return; }
          out.innerHTML = summaryCards([[rows.length - 1, 'data rows'], [(rows[0] || []).length, 'columns']]) +
            '<h3>Preview (first 10 rows)</h3>' + previewTable(rows, 10) +
            '<p><button class="btn" id="dl-csv">Download CSV (UTF-8)</button></p>';
          $('dl-csv').addEventListener('click', function () { download('converted.csv', T.stringifyCSV(rows)); });
        }
      } catch (e) { showError(e.message); }
    });
  }
  var runBtn = $('run');
  if (runBtn) runBtn.addEventListener('click', run);
  var fileEl = $('file');
  if (fileEl) fileEl.addEventListener('change', function () { if (fileEl.files[0]) run(); });
})();
