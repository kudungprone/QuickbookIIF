import express from 'express';
import multer from 'multer';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { createRequire } from 'module';
import { extractLines, parseBill, parseAccountList, parseClassList, resolveAccount, expandSplits, parseCbpFigures, generateIIF, generateInvoiceIIF, isItemMode, collapseSplits } from './parser.js';
import { invoicePdfBuffer, invoicesCombinedBuffer } from './invoice-pdf.js';

import { getAccounts, saveAccounts, getClasses, saveClasses, getMappings, saveMapping, deleteMapping, mappingLookup, getInvoiceNext, saveInvoiceNext, getCustomers, saveCustomers, getInvoiceLog, appendInvoiceLog, getWorkspaces, setActiveWorkspace, createWorkspace, renameWorkspace } from './store.js';

const require = createRequire(import.meta.url);
const JSZip = require('jszip');
const XLSX = require('xlsx');

// Parse a customer-list .xlsx (columns: Customer, CustomerBillName, Address) into objects.
function parseCustomersXlsx(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const ws = wb.Sheets['Sheet1'] || wb.Sheets[wb.SheetNames[wb.SheetNames.length - 1]];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
  const out = [];
  for (const r of rows) {
    const display = String(r[0] || '').trim();
    if (!display || /^customer$/i.test(display)) continue;
    out.push({ display, billName: String(r[1] || '').trim() || display, address: String(r[2] || '').trim() });
  }
  return out;
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

app.use(express.json({ limit: '5mb' }));
app.use(express.static(join(__dirname, 'public')));

// ---- Account list ----
app.get('/api/accounts', (req, res) => {
  res.json({ accounts: getAccounts(), mappings: getMappings(), classes: getClasses(), invoiceNext: getInvoiceNext(), customers: getCustomers(), invoiceLog: getInvoiceLog(), workspaces: getWorkspaces() });
});

// ---- Company workspaces ----
// Chart of Accounts + mappings are shared; class list / customers / invoice numbering
// and register belong to the active company.
app.get('/api/workspaces', (req, res) => res.json(getWorkspaces()));

// switch company -> hand back the state that changed with it
app.post('/api/workspaces/active', (req, res) => {
  const ws = setActiveWorkspace((req.body || {}).id);
  res.json({ workspaces: ws, classes: getClasses(), customers: getCustomers(), invoiceNext: getInvoiceNext(), invoiceLog: getInvoiceLog() });
});

app.post('/api/workspaces', (req, res) => {
  try {
    const ws = createWorkspace((req.body || {}).name);
    res.json({ workspaces: ws, classes: getClasses(), customers: getCustomers(), invoiceNext: getInvoiceNext(), invoiceLog: getInvoiceLog() });
  } catch (e) {
    res.status(400).json({ error: String(e.message || e) });
  }
});

app.patch('/api/workspaces', (req, res) => {
  try {
    const { id, name } = req.body || {};
    res.json({ workspaces: renameWorkspace(id, name) });
  } catch (e) {
    res.status(400).json({ error: String(e.message || e) });
  }
});

// ---- Invoice register (Data tab) ----
app.post('/api/invoice-log', (req, res) => {
  const merged = appendInvoiceLog((req.body || {}).entries || []);
  res.json({ log: merged });
});

// ---- Customer template (xlsx) to fill and re-import ----
app.get('/api/customer-template', (req, res) => {
  const cust = getCustomers();
  const data = [['Customer', 'CustomerBillName', 'Address'], ...cust.map(c => [c.display, c.billName, c.address])];
  if (!cust.length) data.push(['Tên hiển thị trên web', 'Tên trên bill (QuickBooks)', 'Địa chỉ']);
  const ws = XLSX.utils.aoa_to_sheet(data);
  ws['!cols'] = [{ wch: 34 }, { wch: 26 }, { wch: 40 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="customer-template.xlsx"');
  res.send(buf);
});

// ---- Customer list (xlsx: Customer / CustomerBillName / Address) ----
app.post('/api/customers', upload.single('file'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Chưa chọn file customer list' });
    const list = parseCustomersXlsx(req.file.buffer);
    if (!list.length) return res.status(422).json({ error: 'Không đọc được khách nào' });
    saveCustomers(list);
    res.json({ customers: list, count: list.length });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
});

// ---- Invoice next-number memory ----
app.post('/api/invoice-next', (req, res) => {
  saveInvoiceNext((req.body || {}).next);
  res.json({ ok: true, next: getInvoiceNext() });
});

// Build the invoice objects (+ filenames) from item-mode bills.
function buildInvoiceDocs(bills, por) {
  const parentOf = b => (b.parentClass !== undefined && b.parentClass !== null) ? b.parentClass : (por || '').trim();
  const custMap = Object.fromEntries(getCustomers().map(c => [c.display, c]));
  const safe = s => String(s || '').replace(/[\\/:*?"<>|]/g, '').trim();
  const round2 = n => Math.round(n * 100) / 100;
  return bills.filter(b => isItemMode(parentOf(b))).map(b => {
    const lines = collapseSplits(b.lineItems).filter(li => li.amount != null && !isNaN(li.amount));
    const total = round2(lines.reduce((s, l) => s + Number(l.amount), 0));
    const cinfo = custMap[b.invCustomer] || { billName: b.invCustomer, address: '' };
    const prefix = /^NP/i.test(cinfo.billName || b.invCustomer || '') ? 'NP' : 'CSM'; // Cantho -> CSM, NP -> NP
    const fname = `${safe(prefix)} - ${safe(b.invNo)} - ${safe(b.container)}.pdf`;
    return { fname, inv: { invNo: b.invNo, customer: cinfo.billName, address: cinfo.address, date: b.date, container: b.container, item: b.item, lines, total } };
  });
}

// ---- Preview: all invoices in ONE pdf (one per page) ----
app.post('/api/invoice-preview', async (req, res) => {
  try {
    const { bills, por } = req.body || {};
    if (!Array.isArray(bills)) return res.status(400).json({ error: 'Không có dữ liệu' });
    const docs = buildInvoiceDocs(bills, por);
    if (!docs.length) return res.status(400).json({ error: 'Không có invoice nào' });
    const buf = await invoicesCombinedBuffer(docs.map(d => d.inv));
    res.setHeader('Content-Type', 'application/pdf');
    res.send(buf);
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
});

// ---- Print invoices to PDF (one file per invoice), returned as a ZIP ----
app.post('/api/invoice-pdf', async (req, res) => {
  try {
    const { bills, por } = req.body || {};
    if (!Array.isArray(bills)) return res.status(400).json({ error: 'Không có dữ liệu' });
    const docs = buildInvoiceDocs(bills, por);
    if (!docs.length) return res.status(400).json({ error: 'Không có invoice nào' });
    const zip = new JSZip();
    for (const d of docs) zip.file(d.fname, await invoicePdfBuffer(d.inv));
    const content = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="invoices-pdf.zip"');
    res.send(content);
  } catch (e) {
    if (!res.headersSent) res.status(500).json({ error: String(e.message || e) });
  }
});

// ---- Invoice (AR) IIF from Bill Service bills ----
app.post('/api/invoice-iif', (req, res) => {
  try {
    const { bills, arAccount, incomeAccount, por } = req.body || {};
    if (!Array.isArray(bills) || bills.length === 0) return res.status(400).json({ error: 'Không có dữ liệu bill' });
    const custMap = Object.fromEntries(getCustomers().map(c => [c.display, c]));
    const iif = generateInvoiceIIF(bills, { arAccount, incomeAccount, por, custMap });
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment; filename="invoices.iif"');
    res.send(iif);
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
});

// ---- Class list ----
app.post('/api/classes', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Chưa chọn file class list' });
    const classes = await parseClassList(new Uint8Array(req.file.buffer));
    if (!classes.length) return res.status(422).json({ error: 'Không đọc được class nào từ file' });
    saveClasses(classes);
    res.json({ classes, count: classes.length });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
});

// Upload the QuickBooks Chart of Accounts PDF -> parse the Merchandise Clearing Fee branch, persist.
app.post('/api/accounts', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Chưa chọn file account list' });
    const root = (req.body && req.body.root) || 'Merchandise Clearing Fee';
    const accounts = await parseAccountList(new Uint8Array(req.file.buffer), root);
    if (!accounts.length) return res.status(422).json({ error: `Không tìm thấy account nào trong nhánh "${root}"` });
    saveAccounts(accounts);
    res.json({ accounts, count: accounts.length });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
});

// ---- Mappings ----
app.post('/api/mappings', (req, res) => {
  const { description, account } = req.body || {};
  if (!description || !account) return res.status(400).json({ error: 'Thiếu description hoặc account' });
  saveMapping(description, account);
  res.json({ ok: true, mappings: getMappings() });
});
app.delete('/api/mappings', (req, res) => {
  deleteMapping((req.body || {}).description);
  res.json({ ok: true, mappings: getMappings() });
});

// ---- Parse bills ----
app.post('/api/parse', upload.array('files'), async (req, res) => {
  try {
    const files = req.files || [];
    if (files.length === 0) return res.status(400).json({ error: 'Chưa có file PDF nào' });
    const accounts = getAccounts();
    const maps = mappingLookup();
    const results = [];
    for (const f of files) {
      try {
        const lines = await extractLines(new Uint8Array(f.buffer));
        const bill = parseBill(lines);
        // resolve each line item's account against the account list + remembered mappings
        for (const li of bill.lineItems) {
          const r = resolveAccount(li.description, accounts, maps);
          li.account = r.account || li.description;
          li.matchType = r.matchType;
          li.score = r.score;
          li.suggestions = r.suggestions;
        }
        // expand special CBP lines into 3 pre-mapped sub-lines (amounts entered manually)
        bill.lineItems = expandSplits(bill.lineItems, accounts,
          () => 'cbp-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
        results.push({ filename: f.originalname, ...bill });
      } catch (e) {
        results.push({ filename: f.originalname, error: String(e.message || e), warnings: ['Không đọc được PDF'], lineItems: [] });
      }
    }
    res.json({ bills: results, accounts, hasAccounts: accounts.length > 0 });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
});

// ---- Read a CBP attachment -> Sect122 / MPF / HMF amounts ----
app.post('/api/cbp', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Chưa chọn file' });
    const lines = await extractLines(new Uint8Array(req.file.buffer));
    const figures = parseCbpFigures(lines);
    res.json(figures);
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
});

// ---- Generate IIF ----
app.post('/api/iif', (req, res) => {
  try {
    const { bills, apAccount, itemAccount, por, mode } = req.body || {};
    if (!Array.isArray(bills) || bills.length === 0) return res.status(400).json({ error: 'Không có dữ liệu bill' });
    const m = mode === 'service' ? 'service' : 'expense';
    const iif = generateIIF(bills, { apAccount, itemAccount, por, mode: m });
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="bills-${m}.iif"`);
    res.send(iif);
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`\n  QuickBook tools đang chạy: http://localhost:${PORT}\n`);
});
