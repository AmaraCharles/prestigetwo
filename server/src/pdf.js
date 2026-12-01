import PDFDocument from 'pdfkit';
import { settings } from './settings.js';
import { fmt } from './util.js';

/** Stream a simple branded PDF. rows: [[label, value]] for receipts; table: {head, body} for statements. */
export function sendPdf(res, filename, { title, subtitle, info = [], table }) {
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  doc.pipe(res);
  const g = settings().general;
  doc.fillColor('#0f766e').fontSize(20).text(g.site_name, { continued: false });
  doc.fillColor('#111827').fontSize(14).moveDown(0.3).text(title);
  if (subtitle) doc.fillColor('#6b7280').fontSize(9).text(subtitle);
  doc.moveDown();
  doc.fillColor('#111827').fontSize(10);
  for (const [k, v] of info) {
    const y = doc.y;
    doc.font('Helvetica-Bold').text(k, 40, y, { width: 170 });
    doc.font('Helvetica').text(String(v ?? '-'), 215, y, { width: 340 });
    doc.moveDown(0.4);
  }
  if (table) {
    doc.moveDown();
    const widths = table.widths || table.head.map(() => 515 / table.head.length);
    const drawRow = (cells, bold) => {
      if (doc.y > 760) doc.addPage();
      const y = doc.y;
      let x = 40;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
      let h = 0;
      cells.forEach((c, i) => {
        doc.text(String(c ?? ''), x, y, { width: widths[i] - 4 });
        h = Math.max(h, doc.y - y);
        x += widths[i];
      });
      doc.y = y + h + 4;
      doc.moveTo(40, doc.y - 2).lineTo(555, doc.y - 2).strokeColor('#e5e7eb').stroke();
    };
    drawRow(table.head, true);
    table.body.forEach((r) => drawRow(r));
  }
  doc.end();
}

export const m = (c) => `${fmt(c)} ${settings().general.currency}`;
