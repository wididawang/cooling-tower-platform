/*
 * 单台用料 / 采购清单 Excel 解析（纯函数，不碰 DOM）。
 * 浏览器里挂到 window.CoolingTowerExcel；Node 里 require 后挂在 globalThis.CoolingTowerExcel，用于回归测试。
 *
 * 约定输入：rows 是 XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' }) 得到的二维数组；
 * 有合并单元格的先用 fillMerges(rows, ws['!merges']) 铺平再传进来。
 * 支持两种表头：
 *   1) 单台用料表：分类 / 规格 / 单台数量 / 单位 / 备注（可选名称列），第 1 行标题「型号 单台用料」
 *   2) 采购清单（订单配置表）：序号 / 组件名称 / 型号规格 / 采购数量 / 单位 / 备注，上方有「型号：」「数量: N台」
 * 只负责「按规则读出来」，不替用户改数；阻塞问题写进 problems，不拦导入的提示写进 warnings。
 */
(function (global) {
  'use strict';

  var WHOLE_UNITS = ['件', '张', '台', '个', '套', '只', '根', '块', '组', '副', '把', '片', '支', '座', '扇', '层', '条'];

  function toText(v) {
    if (v === null || v === undefined) return '';
    return String(v).replace(/\u00a0/g, ' ').trim();
  }

  function fileBaseName(fileName) {
    return String(fileName || '').replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').trim();
  }

  /* 合并单元格铺平：把合并区域左上角的值填到区域内每个空格（已有值的不覆盖） */
  function fillMerges(rows, merges) {
    if (!merges || !merges.length) return rows;
    for (var m = 0; m < merges.length; m++) {
      var mg = merges[m];
      var top = rows[mg.s.r];
      var v = top ? top[mg.s.c] : '';
      if (v === undefined || v === null || v === '') continue;
      for (var r = mg.s.r; r <= mg.e.r; r++) {
        if (!rows[r]) rows[r] = [];
        for (var c = mg.s.c; c <= mg.e.c; c++) {
          if (rows[r][c] === undefined || rows[r][c] === null || rows[r][c] === '') rows[r][c] = v;
        }
      }
    }
    return rows;
  }

  /* 标题拆成 型号 + 配置名：去掉「单台用料」后缀；结尾括号里的内容当配置名 */
  function splitTitle(titleRaw, fileName) {
    var t = toText(titleRaw).replace(/\s+/g, ' ');
    t = t.replace(/\s*单台用料\s*$/, '').trim();
    if (!t && fileName) t = fileBaseName(fileName);
    var m = t.match(/^(.*?)\s*[（(]([^（）()]+)[)）]\s*$/);
    if (m && m[1].trim()) {
      return { modelCode: m[1].trim(), configurationName: m[2].trim() };
    }
    return { modelCode: t, configurationName: '' };
  }

  /* 分类名归一：去空白；结尾带括号说明的（冷却器（单排22根））去掉括号部分再试 */
  function normCategory(s) {
    return toText(s).replace(/\s+/g, '').replace(/[（(][^（）()]*[）)]$/, '');
  }

  /* 在前 maxScan 行里找表头：两套表头都认 */
  function findHeader(rows, maxScan) {
    var limit = Math.min(rows.length, maxScan || 20);
    for (var i = 0; i < limit; i++) {
      var row = rows[i] || [];
      var cols = { category: -1, name: -1, spec: -1, unit: -1, qty: -1, note: -1 };
      var qtyHeader = '';
      for (var j = 0; j < row.length; j++) {
        var t = toText(row[j]).replace(/\s+/g, '');
        if (!t) continue;
        if (cols.category < 0 && /^(分类|材料分类|分类名称|组件名称|组件|部件名称|部件)$/.test(t)) cols.category = j;
        else if (cols.name < 0 && /^(名称|材料名称|品名)$/.test(t)) cols.name = j;
        else if (cols.spec < 0 && /^(规格|型号规格|规格型号|规格\/管径)$/.test(t)) cols.spec = j;
        else if (cols.unit < 0 && /^(单位|计量单位)$/.test(t)) cols.unit = j;
        else if (cols.qty < 0 && /^(单台数量|单台用量|数量|用量|采购数量|采购量)$/.test(t)) { cols.qty = j; qtyHeader = t; }
        else if (cols.note < 0 && /^(备注|说明)$/.test(t)) cols.note = j;
      }
      if (cols.category >= 0 && cols.qty >= 0) return { rowIndex: i, cols: cols, qtyHeader: qtyHeader };
    }
    return null;
  }

  /* 表头上方 meta 行：型号： XXX / 数量: N台 */
  function readMeta(rows, headerRowIndex) {
    var meta = { model: '', towerQty: 0 };
    for (var r = 0; r < headerRowIndex; r++) {
      var row = rows[r] || [];
      for (var j = 0; j < row.length; j++) {
        var t = toText(row[j]).replace(/\s+/g, '');
        if (!t) continue;
        var next = '';
        for (var k = j + 1; k < row.length; k++) {
          var v = toText(row[k]);
          if (v) { next = v; break; }
        }
        if (!next) continue;
        if (!meta.model && /^型号[:：]?$/.test(t)) meta.model = next;
        if (!meta.towerQty && /^数量[:：]?$/.test(t)) {
          var m = next.match(/^(\d+(?:\.\d+)?)\s*台/);
          if (m) meta.towerQty = Number(m[1]);
        }
      }
    }
    return meta;
  }

  /*
   * rows: 二维数组（已 fillMerges）
   * options: { categoryLabels: 模板里已有的分类名数组, fileName: 文件名（兜底型号） }
   */
  function parseSheetRows(rows, options) {
    options = options || {};
    rows = rows || [];
    var labels = (options.categoryLabels || []).map(toText);
    var labelSet = {};
    for (var k = 0; k < labels.length; k++) labelSet[labels[k]] = true;

    var h = findHeader(rows, 20);
    if (!h) {
      throw new Error('没找到表头：需要「分类/组件名称」+「单台数量/采购数量」两列');
    }
    var isPurchase = h.qtyHeader === '采购数量' || h.qtyHeader === '采购量';
    var meta = readMeta(rows, h.rowIndex);
    var towerQty = meta.towerQty > 0 ? meta.towerQty : 1;
    var qtyLabel = isPurchase ? '采购数量' : '单台数量';

    var titleRaw = '';
    for (var r = 0; r < h.rowIndex; r++) {
      var cells = (rows[r] || []).map(toText).filter(Boolean);
      if (cells.length) { titleRaw = cells[0]; break; }
    }
    var title = splitTitle(titleRaw, options.fileName);

    var result = {
      format: isPurchase ? 'purchase' : 'single',
      titleRaw: titleRaw,
      modelCode: title.modelCode,
      configurationName: title.configurationName,
      towerQty: towerQty,
      headerExcelRow: h.rowIndex + 1,
      cols: h.cols,
      rows: [],
      skipped: [],
      warnings: []
    };

    if (meta.model) {
      result.modelCode = meta.model;
      result.configurationName = '';
    } else if (/配置表|采购清单|订单配置/.test(titleRaw)) {
      result.modelCode = fileBaseName(options.fileName);
      result.configurationName = '';
      result.warnings.push('表头上面没找到「型号：」，型号按文件名取：' + result.modelCode);
    } else if (!titleRaw) {
      result.warnings.push('标题行没找到，型号按文件名取：' + (title.modelCode || '（空）'));
    }
    if (isPurchase && !meta.towerQty) {
      result.warnings.push('没读到「数量: N台」，按 1 台处理');
    }
    if (!result.modelCode) {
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
      var firstCell = pick(row, 0);
      var cat = pick(row, h.cols.category);
      var name = pick(row, h.cols.name);
      var spec = pick(row, h.cols.spec);
      var unit = pick(row, h.cols.unit);
      var note = pick(row, h.cols.note);
      var rawQty = h.cols.qty >= 0 ? row[h.cols.qty] : '';
      var qtyText = toText(rawQty);

      if (/^下单日期/.test(firstCell) || /^\d+(\.\d+)?$/.test(cat)) {
        result.skipped.push({ excelRow: excelRow, reason: '非数据行', preview: [firstCell, cat].filter(Boolean).join(' ').slice(0, 40) });
        continue;
      }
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

      // 分类匹配：先原样匹配，再归一（去空白、去结尾括号说明）匹配
      var catNorm = normCategory(cat);
      var matched = labelSet[cat] ? cat : (labelSet[catNorm] ? catNorm : '');
      var known = !!matched;
      var displayCat = known ? matched : cat.replace(/\s+/g, ' ');

      var problems = [];
      var warnings = [];
      var qty = null;
      if (qtyText === '') {
        qty = null;
        warnings.push(qtyLabel + '为空，先留空');
      } else if (typeof rawQty === 'number' && isFinite(rawQty)) {
        qty = rawQty;
      } else if (/^-?\d+(\.\d+)?$/.test(qtyText)) {
        qty = Number(qtyText);
      } else {
        problems.push(qtyLabel + '不是纯数字：「' + qtyText + '」');
      }

      if (qty !== null && isPurchase && towerQty > 1) {
        var per = qty / towerQty;
        if (unit && WHOLE_UNITS.indexOf(unit) >= 0 && Math.floor(per) !== per) {
          problems.push('采购数量 ' + qtyText + ' ÷ ' + towerQty + ' 台 = ' + per + '，单位「' + unit + '」只能填整数');
        } else {
          warnings.push('采购数量 ' + qtyText + ' 按 ' + towerQty + ' 台折成单台 ' + per);
          qty = per;
        }
      }
      if (qty !== null) {
        if (qty < 0) problems.push('数量是负数：「' + qtyText + '」');
        else if (unit && WHOLE_UNITS.indexOf(unit) >= 0 && Math.floor(qty) !== qty) {
          problems.push('单位「' + unit + '」只能填整数，现在是 ' + qtyText);
        }
      }

      if (!known) problems.push('未知分类「' + displayCat + '」');

      result.rows.push({
        excelRow: excelRow,
        categoryLabel: displayCat,
        name: name,
        spec: spec,
        unit: unit,
        qtyPerTower: qty,
        rawQty: qtyText,
        note: note,
        knownCategory: known,
        ok: problems.length === 0,
        problems: problems,
        warnings: warnings
      });
    }

    return result;
  }

  global.CoolingTowerExcel = {
    WHOLE_UNITS: WHOLE_UNITS,
    fillMerges: fillMerges,
    splitTitle: splitTitle,
    findHeader: findHeader,
    parseSheetRows: parseSheetRows
  };
})(typeof window !== 'undefined' ? window : globalThis);