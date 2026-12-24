/*
 * 单台用料 Excel 解析（纯函数，不碰 DOM）。
 * 浏览器里挂到 window.CoolingTowerExcel；Node 里 require 后挂在 globalThis.CoolingTowerExcel，用于回归测试。
 *
 * 约定输入：rows 是 XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' }) 得到的二维数组。
 * 只负责「按规则读出来」，不替用户改数；拿不准的写进 problems，由界面列出来。
 */
(function (global) {
  'use strict';

  var WHOLE_UNITS = ['件', '张', '台', '个', '套', '只', '根', '块', '组', '副', '把', '片', '支', '座', '扇', '层', '条'];

  function toText(v) {
    if (v === null || v === undefined) return '';
    return String(v).replace(/\u00a0/g, ' ').trim();
  }

  /* 标题拆成 型号 + 配置名：去掉「单台用料」后缀；结尾括号里的内容当配置名 */
  function splitTitle(titleRaw, fileName) {
    var t = toText(titleRaw).replace(/\s+/g, ' ');
    t = t.replace(/\s*单台用料\s*$/, '').trim();
    if (!t && fileName) {
      t = String(fileName).replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').trim();
    }
    var m = t.match(/^(.*?)\s*[（(]([^（）()]+)[)）]\s*$/);
    if (m && m[1].trim()) {
      return { modelCode: m[1].trim(), configurationName: m[2].trim() };
    }
    return { modelCode: t, configurationName: '' };
  }

  /* 在前 maxScan 行里找表头：必须同时有「分类」和「单台数量/数量/用量」列 */
  function findHeader(rows, maxScan) {
    var limit = Math.min(rows.length, maxScan || 20);
    for (var i = 0; i < limit; i++) {
      var row = rows[i] || [];
      var cols = { category: -1, name: -1, spec: -1, unit: -1, qty: -1, note: -1 };
      for (var j = 0; j < row.length; j++) {
        var t = toText(row[j]).replace(/\s+/g, '');
        if (!t) continue;
        if (cols.category < 0 && (t === '分类' || t === '材料分类' || t === '分类名称')) cols.category = j;
        else if (cols.name < 0 && (t === '名称' || t === '材料名称' || t === '品名')) cols.name = j;
        else if (cols.spec < 0 && (t === '规格' || t === '型号规格' || t === '规格型号' || t === '规格/管径')) cols.spec = j;
        else if (cols.unit < 0 && (t === '单位' || t === '计量单位')) cols.unit = j;
        else if (cols.qty < 0 && /^(单台数量|单台用量|数量|用量)$/.test(t)) cols.qty = j;
        else if (cols.note < 0 && (t === '备注' || t === '说明')) cols.note = j;
      }
      if (cols.category >= 0 && cols.qty >= 0) return { rowIndex: i, cols: cols };
    }
    return null;
  }

  /*
   * rows: 二维数组
   * options: { categoryLabels: 模板里已有的分类名数组, fileName: 文件名（标题为空时兜底型号） }
   */
  function parseSheetRows(rows, options) {
    options = options || {};
    rows = rows || [];
    var labels = (options.categoryLabels || []).map(toText);
    var labelSet = {};
    for (var k = 0; k < labels.length; k++) labelSet[labels[k]] = true;

    var h = findHeader(rows, 20);
    if (!h) {
      throw new Error('没找到表头：需要同时有「分类」和「单台数量」两列');
    }

    var titleRaw = '';
    for (var r = 0; r < h.rowIndex; r++) {
      var cells = (rows[r] || []).map(toText).filter(Boolean);
      if (cells.length) { titleRaw = cells[0]; break; }
    }
    var title = splitTitle(titleRaw, options.fileName);

    var result = {
      titleRaw: titleRaw,
      modelCode: title.modelCode,
      configurationName: title.configurationName,
      headerExcelRow: h.rowIndex + 1,
      cols: h.cols,
      rows: [],
      skipped: [],
      warnings: []
    };
    if (!titleRaw) {
      result.warnings.push('标题行没找到，型号按文件名取：' + (title.modelCode || '（空）'));
    }
    if (!title.modelCode) {
      result.warnings.push('没识别出型号，请手动填');
    }

    var pick = function (row, col) { return col >= 0 ? toText(row[col]) : ''; };

    for (var i = h.rowIndex + 1; i < rows.length; i++) {
      var row = rows[i] || [];
      var nonEmpty = false;
      for (var c = 0; c < row.length; c++) {
        if (toText(row[c]) !== '') { nonEmpty = true; break; }
      }
      if (!nonEmpty) continue;

      var excelRow = i + 1;
      var cat = pick(row, h.cols.category);
      var name = pick(row, h.cols.name);
      var spec = pick(row, h.cols.spec);
      var unit = pick(row, h.cols.unit);
      var note = pick(row, h.cols.note);
      var rawQty = h.cols.qty >= 0 ? row[h.cols.qty] : '';
      var qtyText = toText(rawQty);

      if (/合计|小计|总计/.test(cat)) {
        result.skipped.push({
          excelRow: excelRow,
          reason: '合计行',
          preview: [cat, qtyText].filter(Boolean).join(' ')
        });
        continue;
      }
      if (!cat) {
        var preview = row.map(toText).filter(Boolean).join(' ');
        result.skipped.push({ excelRow: excelRow, reason: '分类列为空', preview: preview });
        continue;
      }

      var problems = [];
      var qty = null;
      if (qtyText === '') {
        problems.push('单台数量为空');
      } else if (typeof rawQty === 'number' && isFinite(rawQty)) {
        qty = rawQty;
      } else if (/^-?\d+(\.\d+)?$/.test(qtyText)) {
        qty = Number(qtyText);
      } else {
        problems.push('单台数量不是纯数字：「' + qtyText + '」');
      }
      if (qty !== null) {
        if (qty < 0) problems.push('数量是负数：「' + qtyText + '」');
        else if (unit && WHOLE_UNITS.indexOf(unit) >= 0 && Math.floor(qty) !== qty) {
          problems.push('单位「' + unit + '」只能填整数，现在是 ' + qtyText);
        }
      }

      var known = !!labelSet[cat];
      if (!known) problems.push('未知分类「' + cat + '」');

      result.rows.push({
        excelRow: excelRow,
        categoryLabel: cat,
        name: name,
        spec: spec,
        unit: unit,
        qtyPerTower: qty,
        rawQty: qtyText,
        note: note,
        knownCategory: known,
        ok: problems.length === 0,
        problems: problems
      });
    }

    return result;
  }

  global.CoolingTowerExcel = {
    WHOLE_UNITS: WHOLE_UNITS,
    splitTitle: splitTitle,
    findHeader: findHeader,
    parseSheetRows: parseSheetRows
  };
})(typeof window !== 'undefined' ? window : globalThis);