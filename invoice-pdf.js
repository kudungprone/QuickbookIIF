// Invoice PDF matching the Goody Foods invoice form.
import PDFDocument from 'pdfkit';

const SELLER = {
  name: 'Goody Foods Corporation',
  addr: ['3249 W HUNTINGTON DR', 'PHOENIX, AZ 85041-4340'],
};
const money = n => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * @param {object} inv { invNo, customer, address, date, container, item, lines:[{description,qty,rate,amount}], total }
 * @returns {Promise<Buffer>}
 */
// Draw one invoice onto the current page of an existing PDFDocument.
function drawInvoice(doc, inv) {
    const L = 50, R = 562; // left / right content edges

    // ----- Header: seller (left) + "Invoice" (right) -----
    doc.font('Helvetica-Bold').fontSize(13).text(SELLER.name, L, 50);
    doc.font('Helvetica').fontSize(9);
    SELLER.addr.forEach((line, i) => doc.text(line, L, 68 + i * 12));
    doc.font('Helvetica-Bold').fontSize(26).text('Invoice', 360, 46, { width: R - 360, align: 'right' });

    // ----- Bill To (left) -----
    let y = 130;
    doc.font('Helvetica-Bold').fontSize(10).text('Bill To', L, y);
    doc.font('Helvetica').fontSize(10);
    y += 15;
    doc.text(inv.customer || '', L, y); y += 13;
    String(inv.address || '').split(/\r?\n/).filter(Boolean).forEach(line => { doc.text(line, L, y); y += 13; });

    // ----- Invoice meta (right) -----
    const metaX = 380, valX = 470;
    let my = 130;
    const meta = [['Invoice #', inv.invNo], ['Date', inv.date], ['Container #', inv.container], ['Due Date', inv.date]];
    for (const [lbl, val] of meta) {
      doc.font('Helvetica-Bold').fontSize(10).text(lbl, metaX, my);
      doc.font('Helvetica').fontSize(10).text(String(val || ''), valX, my, { width: R - valX });
      my += 16;
    }

    // ----- Line-items table -----
    const cols = [
      { x: L, w: 250, t: 'Description', a: 'left' },
      { x: 300, w: 70, t: 'Quantity', a: 'center' },
      { x: 370, w: 45, t: 'U/M', a: 'center' },
      { x: 415, w: 75, t: 'Price Each', a: 'right' },
      { x: 490, w: 72, t: 'Amount', a: 'right' },
    ];
    let ty = Math.max(y, my) + 20;
    // header
    doc.rect(L, ty, R - L, 20).fill('#e8e8e8');
    doc.fillColor('#000').font('Helvetica-Bold').fontSize(9.5);
    for (const c of cols) doc.text(c.t, c.x + 3, ty + 6, { width: c.w - 6, align: c.a });
    ty += 20;
    // rows
    doc.font('Helvetica').fontSize(9.5);
    let shade = false;
    for (const li of (inv.lines || [])) {
      const desc = li.description || '';
      const h = doc.heightOfString(desc, { width: cols[0].w - 6 });
      const rowH = Math.max(16, h + 6);
      if (shade) { doc.rect(L, ty, R - L, rowH).fill('#f2f2f2'); doc.fillColor('#000'); }
      shade = !shade;
      const cells = [desc, li.qty != null ? String(li.qty) : '', '', li.rate != null ? money(li.rate) : '', money(li.amount)];
      cols.forEach((c, i) => doc.text(cells[i], c.x + 3, ty + 4, { width: c.w - 6, align: c.a }));
      ty += rowH;
    }
    doc.moveTo(L, ty).lineTo(R, ty).strokeColor('#bbb').stroke();

    // ----- Footer (left) + totals (right) — fixed near the bottom, kept within one page -----
    const fy = 600;
    doc.font('Helvetica').fontSize(7.5).fillColor('#000');
    doc.text('Amount due is based on the term above. A service charge of 1.5% will be added to all balance overdue days (18% per annum)', L, fy, { width: 285 });
    doc.text('Please remit payment to: GOODY FOODS CORPORATION', L, fy + 24, { width: 285 });
    doc.text('Address: 3249 W HUNTINGTON DR PHOENIX, AZ 85041-4340', L, fy + 34, { width: 285 });
    doc.text('Wire information:', L, fy + 46);
    doc.text('Bank Name: Bank of America', L, fy + 56);
    doc.text('Bank Address: 4741 E Ray Rd, Phoenix, AZ 85044', L, fy + 66);
    doc.text('Routing #: 026009593', L, fy + 76);
    doc.text('Account #: 457052652376', L, fy + 86);
    doc.text('SWIFT code: BOFAUS3N', L, fy + 96);

    // Totals: only Total (Payments/Credits & Balance Due removed per request)
    const total = Number(inv.total || 0);
    doc.font('Helvetica-Bold').fontSize(13).text('Total', 335, fy + 20, { width: 110, align: 'left' });
    doc.font('Helvetica-Bold').fontSize(13).text('$' + money(total), 445, fy + 20, { width: R - 445, align: 'right' });
}

function docToBuffer(doc) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', c => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

/** One invoice -> a single-page PDF buffer. */
export function invoicePdfBuffer(inv) {
  const doc = new PDFDocument({ size: 'LETTER', margin: 50 });
  drawInvoice(doc, inv);
  return docToBuffer(doc);
}

/** Many invoices -> one PDF (one invoice per page) for preview. */
export function invoicesCombinedBuffer(invoices) {
  const doc = new PDFDocument({ size: 'LETTER', margin: 50, autoFirstPage: false });
  for (const inv of invoices) { doc.addPage(); drawInvoice(doc, inv); }
  if (!invoices.length) doc.addPage();
  return docToBuffer(doc);
}
