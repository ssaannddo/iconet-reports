// src/util/exports.js
const path = require('path');
const os = require('os');
const fs = require('fs');
const { fileURLToPath } = require('url');
const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');

function ensureDir() {
  const dir = path.join(os.homedir(), 'iconet-reports-exports');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function resolveLogoPath(logoPath) {
  if (!logoPath) return null;

  try {
    if (typeof logoPath === 'string' && logoPath.startsWith('file:')) {
      return fileURLToPath(logoPath);
    }
  } catch (_) {}

  if (path.isAbsolute(logoPath)) return logoPath;
  return path.resolve(__dirname, '..', 'renderer', logoPath);
}

async function exportCSV(rows, targetPath) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('Nada que exportar');
  const headers = Object.keys(rows[0]);
  const csv = [headers.join(',')]
    .concat(
      rows.map(r =>
        headers
          .map(h => {
            const v = r[h] == null ? '' : String(r[h]).replace(/"/g, '""');
            return /[",\n]/.test(v) ? `"${v}"` : v;
          })
          .join(',')
      )
    )
    .join('\n');

  const file = targetPath || path.join(ensureDir(), `reporte_${Date.now()}.csv`);
  fs.writeFileSync(file, csv, 'utf8');
  return { ok: true, file };
}

async function exportXLSX(rows, targetPath) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('Nada que exportar');
  const headers = Object.keys(rows[0]);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Reporte');
  ws.addRow(headers);
  rows.forEach(r => ws.addRow(headers.map(h => r[h])));

  ws.columns.forEach(c => {
    c.width = Math.max(10, String(c.header || '').length + 2);
  });

  const file = targetPath || path.join(ensureDir(), `reporte_${Date.now()}.xlsx`);
  await wb.xlsx.writeFile(file);
  return { ok: true, file };
}

/**
 * PDFKit export (A4 Landscape) con:
 * - Header + logo
 * - Gráfica ajustada (sin invadir tabla)
 * - Tabla con columnas calculadas y paginación automática
 */
async function exportPDF({ rows, title = 'Reporte GLPI', logoPath = null, chartBase64 = null, table = null, targetPath = null }) {
  // Permitimos exportar aunque rows venga vacío si table trae data
  const hasTable = table && Array.isArray(table.headers) && table.headers.length && Array.isArray(table.rows);
  const hasRows = Array.isArray(rows) && rows.length;
  if (!hasRows && !hasTable) throw new Error('Nada que exportar');

  const file = targetPath || path.join(ensureDir(), `reporte_${Date.now()}.pdf`);
  const resolvedLogoPath = resolveLogoPath(logoPath);
  const doc = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    margins: { top: 36, left: 36, right: 36, bottom: 36 }
  });

  const stream = fs.createWriteStream(file);
  doc.pipe(stream);

  // ===== Helpers =====
  function safeText(v) {
    if (v === null || v === undefined) return '';
    return String(v);
  }

  function drawHeader() {
    const startY = doc.y;

    // Logo
    if (resolvedLogoPath && fs.existsSync(resolvedLogoPath)) {
      try {
        doc.image(resolvedLogoPath, doc.page.margins.left, startY, { width: 110 });
      } catch (e) {}
    }

    // Título
    const titleX = doc.page.margins.left + 130;
    doc
      .font('Helvetica-Bold')
      .fontSize(18)
      .fillColor('#0b1f3a')
      .text(title, titleX, startY, {
        width: doc.page.width - doc.page.margins.left - doc.page.margins.right - 130,
        align: 'left'
      });

    doc
      .font('Helvetica')
      .fontSize(10)
      .fillColor('#5c6f86')
      .text('Reporte generado automáticamente', titleX, startY + 24, {
        width: doc.page.width - doc.page.margins.left - doc.page.margins.right - 130,
        align: 'left'
      });

    // Línea
    doc
      .moveTo(doc.page.margins.left, startY + 48)
      .lineTo(doc.page.width - doc.page.margins.right, startY + 48)
      .lineWidth(1)
      .strokeColor('#d7e2f2')
      .stroke();

    doc.y = startY + 60;
  }

  function drawFooter() {
    const y = doc.page.height - doc.page.margins.bottom + 10;
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor('#5c6f86')
      .text('ICONET REPORTS · Exportación PDF', doc.page.margins.left, y, {
        width: doc.page.width - doc.page.margins.left - doc.page.margins.right,
        align: 'right'
      });
  }

  function addPage() {
    drawFooter();
    doc.addPage({ size: 'A4', layout: 'landscape', margins: { top: 36, left: 36, right: 36, bottom: 36 } });
    drawHeader();
  }

  // Calcula anchos de tabla por contenido (limitando extremos)
  function computeColumnWidths(headers, rowsData, maxTableWidth) {
    doc.font('Helvetica').fontSize(9);
    const padding = 10; // padding interno
    const minW = 55;
    const maxW = 220;

    const widths = headers.map((h, i) => {
      let w = doc.widthOfString(safeText(h)) + padding;
      // muestreo de filas (no todas)
      const sample = rowsData.slice(0, 60);
      for (let r = 0; r < sample.length; r++) {
        const cell = (sample[r] && sample[r][i] != null) ? safeText(sample[r][i]) : '';
        const cw = doc.widthOfString(cell) + padding;
        if (cw > w) w = cw;
        if (w > maxW) { w = maxW; break; }
      }
      if (w < minW) w = minW;
      if (w > maxW) w = maxW;
      return w;
    });

    // Ajuste proporcional si se pasa del ancho total
    const total = widths.reduce((a, b) => a + b, 0);
    if (total > maxTableWidth) {
      const ratio = maxTableWidth / total;
      return widths.map(w => Math.max(minW, Math.floor(w * ratio)));
    }
    return widths;
  }

  function drawTable(headers, rowsData) {
    const tableX = doc.page.margins.left;
    const maxTableWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const colW = computeColumnWidths(headers, rowsData, maxTableWidth);

    const rowH = 18;
    const headH = 22;

    function drawHead() {
      // Fondo header
      doc
        .rect(tableX, doc.y, maxTableWidth, headH)
        .fill('#eef4fb');

      doc.fillColor('#0b1f3a').font('Helvetica-Bold').fontSize(9);

      let x = tableX;
      for (let i = 0; i < headers.length; i++) {
        doc.text(safeText(headers[i]), x + 5, doc.y + 6, {
          width: colW[i] - 10,
          ellipsis: true
        });
        x += colW[i];
      }

      // Línea bajo header
      doc
        .moveTo(tableX, doc.y + headH)
        .lineTo(tableX + maxTableWidth, doc.y + headH)
        .lineWidth(1)
        .strokeColor('#d7e2f2')
        .stroke();

      doc.y = doc.y + headH + 2;
      doc.font('Helvetica').fontSize(9).fillColor('#0b1f3a');
    }

    function ensureSpace(needH) {
      const limitY = doc.page.height - doc.page.margins.bottom - 20; // deja espacio a footer
      if (doc.y + needH > limitY) {
        addPage();
        drawHead();
      }
    }

    // Título de tabla
    doc.font('Helvetica-Bold').fontSize(12).fillColor('#0b1f3a').text('Tabla', tableX, doc.y);
    doc.moveDown(0.5);

    drawHead();

    // Filas
    for (let r = 0; r < rowsData.length; r++) {
      ensureSpace(rowH);

      // zebra
      if (r % 2 === 0) {
        doc.rect(tableX, doc.y - 2, maxTableWidth, rowH).fill('#f8fbff');
        doc.fillColor('#0b1f3a');
      }

      let x = tableX;
      for (let c = 0; c < headers.length; c++) {
        doc.text(safeText(rowsData[r][c]), x + 5, doc.y + 3, {
          width: colW[c] - 10,
          ellipsis: true
        });
        x += colW[c];
      }

      // línea suave
      doc
        .moveTo(tableX, doc.y + rowH - 2)
        .lineTo(tableX + maxTableWidth, doc.y + rowH - 2)
        .lineWidth(0.5)
        .strokeColor('#edf2fa')
        .stroke();

      doc.y += rowH;
      doc.fillColor('#0b1f3a');
    }
  }

  // ===== Render =====
  drawHeader();

  // Gráfica
  doc.font('Helvetica-Bold').fontSize(12).fillColor('#0b1f3a').text('Gráfica');
  doc.moveDown(0.5);

  if (chartBase64) {
    try {
      const imgBuf = Buffer.from(chartBase64, 'base64');
      const tmp = path.join(os.tmpdir(), `iconet_chart_${Date.now()}.png`);
      fs.writeFileSync(tmp, imgBuf);

      const availableW = doc.page.width - doc.page.margins.left - doc.page.margins.right;
      const maxH = 260; // clave para que no se encime
      doc.image(tmp, doc.page.margins.left, doc.y, {
        fit: [availableW, maxH],
        align: 'center',
        valign: 'top'
      });

      // Baja el cursor a un punto seguro
      doc.y = doc.y + maxH + 16;
      try { fs.unlinkSync(tmp); } catch (e) {}
    } catch (e) {
      doc.font('Helvetica').fontSize(10).fillColor('#5c6f86').text('No fue posible renderizar la gráfica.');
      doc.moveDown(1);
    }
  } else {
    doc.font('Helvetica').fontSize(10).fillColor('#5c6f86').text('Sin gráfica');
    doc.moveDown(1);
  }

  // Tabla
  if (hasTable) {
    const headers = table.headers.map(h => safeText(h));
    const rowsData = table.rows.map(r => (Array.isArray(r) ? r.map(v => safeText(v)) : []));

    // Si queda poco espacio, manda tabla a página nueva
    const limitY = doc.page.height - doc.page.margins.bottom - 20;
    if (doc.y > limitY - 80) addPage();

    drawTable(headers, rowsData);
  }

  drawFooter();
  doc.end();

  await new Promise(res => stream.on('finish', res));
  return { ok: true, file };
}

module.exports = { exportCSV, exportXLSX, exportPDF };
