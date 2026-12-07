// PDF bill parser + IIF generator (fixed-template: Royal Foods style invoices)
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

/**
 * Extract text from a PDF as an array of visual lines.
 * Items on (roughly) the same Y coordinate are merged into one line,
 * sorted left-to-right by X. This reconstructs the visual layout so
 * table rows / labels stay together.
 * @param {Uint8Array} data  raw PDF bytes
 * @returns {Promise<string[]>}
 */
export async function extractLines(data) {
  const doc = await getDocument({ data, useSystemFonts: true }).promise;
  const allLines = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const rows = new Map(); // yKey -> [{x, str}]
    for (const item of content.items) {
      if (!item.str || !item.str.trim()) continue;
      const y = Math.round(item.transform[5]);
      const x = item.transform[4];
      // bucket y within a few px so slightly misaligned glyphs group together
      let key = null;
      for (const k of rows.keys()) {
        if (Math.abs(k - y) <= 3) { key = k; break; }
      }
      if (key === null) { key = y; rows.set(key, []); }
      rows.get(key).push({ x, str: item.str });
    }
    const sorted = [...rows.entries()].sort((a, b) => b[0] - a[0]); // top -> bottom
    for (const [, parts] of sorted) {
      parts.sort((a, b) => a.x - b.x);
      const line = parts.map(p => p.str).join(' ').replace(/\s+/g, ' ').trim();
      if (line) allLines.push(line);
    }
  }
  await doc.destroy();
  return allLines;
}

/**
 * Extract rows keeping x-position of each token (needed to recover the
 * indentation hierarchy in the Chart of Accounts).
 * @returns {Promise<Array<{firstX:number, tokens:{x:number,str:string}[]}>>}
 */
export async function extractRows(data) {
  const doc = await getDocument({ data, useSystemFonts: true }).promise;
  const out = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const rows = new Map();
    for (const item of content.items) {
      if (!item.str || !item.str.trim()) continue;
      const y = Math.round(item.transform[5]);
      const x = item.transform[4];
      let key = null;
      for (const k of rows.keys()) { if (Math.abs(k - y) <= 3) { key = k; break; } }
      if (key === null) { key = y; rows.set(key, []); }
      rows.get(key).push({ x, str: item.str });
    }
    const sorted = [...rows.entries()].sort((a, b) => b[0] - a[0]);
    for (const [, parts] of sorted) {
      parts.sort((a, b) => a.x - b.x);
      out.push({ firstX: Math.round(parts[0].x), tokens: parts });
    }
  }
  await doc.destroy();
  return out;
}

// Account column ends before the "Type" column (~x 242); tokens left of this belong to the name.
const ACCT_TYPE_X = 220;

/**
 * Parse the QuickBooks Chart of Accounts PDF, rebuild the parent:child
 * hierarchy from indentation, and return only the accounts under a given
 * root branch (default "Merchandise Clearing Fee").
 * @returns {Promise<Array<{name:string, path:string}>>}
 */
export async function parseAccountList(data, rootName = 'Merchandise Clearing Fee') {
  const rows = await extractRows(data);
  const nodes = [];           // {name, path, x}
  const stack = [];           // {name, x}
  for (const row of rows) {
    const nameTokens = row.tokens.filter(t => t.x < ACCT_TYPE_X).map(t => t.str);
    let name = nameTokens.join(' ').replace(/\s+/g, ' ').trim();
    if (!name) continue;
    // skip page headers / footers / column titles
    if (/^Account$/i.test(name)) continue;
    if (/^Chart of Accounts/i.test(name)) continue;
    if (/^Page\s+\d+/i.test(name)) continue;
    const x = row.firstX;
    // pop deeper-or-equal levels, then this node's parent is whatever remains
    while (stack.length && stack[stack.length - 1].x >= x) stack.pop();
    const path = [...stack.map(s => s.name), name].join(':');
    nodes.push({ name, path, x });
    stack.push({ name, x });
  }
  // keep the root branch and everything nested beneath it
  const prefix = rootName + ':';
  const branch = nodes.filter(n => n.name === rootName || n.path.startsWith(prefix));
  // dedupe by path, drop the root itself (it's a header account, not a posting target)
  const seen = new Set();
  const result = [];
  for (const n of branch) {
    if (n.name === rootName) continue;
    if (seen.has(n.path)) continue;
    seen.add(n.path);
    result.push({ name: n.name, path: n.path });
  }
  return result;
}

/**
 * Parse a QuickBooks Class List PDF into full class paths (parent:child),
 * rebuilding the hierarchy from indentation. Trailing columns such as "Active"
 * are dropped by detecting a large horizontal gap after the name.
 * @returns {Promise<Array<{name:string, path:string}>>}
 */
export async function parseClassList(data) {
  const rows = await extractRows(data);
  const nodes = [];
  const stack = [];
  for (const row of rows) {
    const toks = row.tokens;
    // name = leading tokens until a big x-gap (which marks a separate column)
    const nameToks = [toks[0]];
    for (let i = 1; i < toks.length; i++) {
      if (toks[i].x - toks[i - 1].x > 140) break;
      nameToks.push(toks[i]);
    }
    let name = nameToks.map(t => t.str).join(' ').replace(/\s+/g, ' ').trim();
    if (!name) continue;
    if (/^(class(es)?|name|active|inactive)$/i.test(name)) continue;
    if (/class list/i.test(name)) continue;
    if (/^page\s+\d+/i.test(name)) continue;
    const x = row.firstX;
    while (stack.length && stack[stack.length - 1].x >= x) stack.pop();
    const path = [...stack.map(s => s.name), name].join(':');
    nodes.push({ name, path, x });
    stack.push({ name, x });
  }
  const seen = new Set(), out = [];
  for (const n of nodes) { if (seen.has(n.path)) continue; seen.add(n.path); out.push({ name: n.name, path: n.path }); }
  return out;
}

const NUM = /-?[\d,]+\.\d{2}/;

/**
 * Parse extracted lines into a structured bill.
 * @param {string[]} lines
 * @returns {{vendor,invoiceNumber,date,dueDate,container,lineItems,total,warnings}}
 */
export function parseBill(lines) {
  const text = lines.join('\n');
  const warnings = [];

  // Vendor: prefer the explicit "Please remit payment to: X" anchor,
  // fall back to the first non-boilerplate line at the top of the doc.
  let vendor = null;
  const remit = text.match(/remit payment to:\s*(.+)/i);
  if (remit) vendor = remit[1].trim();
  if (!vendor) {
    for (const l of lines) {
      if (/^page \d+ of \d+$/i.test(l)) continue;
      if (/^invoice$/i.test(l)) continue;
      vendor = l.trim();
      break;
    }
  }
  if (!vendor) warnings.push('Không tìm thấy Vendor');

  // Invoice number: label "INVOICE" followed by a code that must contain a digit
  // (avoids matching the standalone "INVOICE" title that precedes "BILL TO ...").
  let invoiceNumber = null;
  const inv = text.match(/INVOICE\s+([A-Z0-9-]*\d[A-Z0-9-]*)/);
  if (inv) invoiceNumber = inv[1].trim();
  if (!invoiceNumber) warnings.push('Không tìm thấy số Invoice');

  // Date (issue date)
  let date = null;
  const dm = text.match(/\bDATE\s+(\d{1,2}\/\d{1,2}\/\d{2,4})/i);
  if (dm) date = normalizeDate(dm[1]);
  if (!date) warnings.push('Không tìm thấy Date');

  // Due date (optional)
  let dueDate = null;
  const dd = text.match(/DUE DATE\s+(\d{1,2}\/\d{1,2}\/\d{2,4})/i);
  if (dd) dueDate = normalizeDate(dd[1]);

  // Container # (optional -> memo)
  let container = null;
  const ci = lines.findIndex(l => /CONTAINER\s*#/i.test(l));
  if (ci !== -1) {
    const inline = lines[ci].match(/CONTAINER\s*#\s*([A-Z0-9]+)/i);
    if (inline) container = inline[1];
    else if (lines[ci + 1] && /^[A-Z0-9]{6,}$/.test(lines[ci + 1].trim())) {
      container = lines[ci + 1].trim();
    }
  }

  // Line items: between the "DESCRIPTION ... AMOUNT" header and "BALANCE DUE"
  const lineItems = [];
  const startIdx = lines.findIndex(l => /DESCRIPTION/i.test(l) && /AMOUNT/i.test(l));
  const endIdx = lines.findIndex(l => /BALANCE DUE/i.test(l));
  if (startIdx !== -1) {
    const last = endIdx === -1 ? lines.length : endIdx;
    for (let i = startIdx + 1; i < last; i++) {
      const row = lines[i].trim();
      if (!row) continue;
      // Preferred layout: "<description> <QTY> <RATE> <AMOUNT>"
      const full = row.match(/^(.+?)\s+(\d+(?:\.\d+)?)\s+([\d,]+\.\d{2})\s+([\d,]+\.\d{2})$/);
      if (full) {
        const desc = full[1].trim();
        lineItems.push({ description: desc, account: desc, qty: parseNum(full[2]), rate: parseNum(full[3]), amount: parseNum(full[4]) });
        continue;
      }
      // Fallback: "<description> ... <AMOUNT>" (strip a trailing integer QTY if present)
      const nums = row.match(new RegExp(NUM.source, 'g'));
      if (!nums || nums.length === 0) continue;
      const firstNumIdx = row.search(NUM);
      let desc = row.slice(0, firstNumIdx).trim().replace(/\s+\d+$/, '');
      if (!desc) continue;
      lineItems.push({ description: desc, account: desc, amount: parseNum(nums[nums.length - 1]) });
    }
  }
  if (lineItems.length === 0) warnings.push('Không tìm thấy dòng chi phí (line items)');

  // Total / balance due
  let total = null;
  const tm = text.match(/BALANCE DUE\s*\$?\s*([\d,]+\.\d{2})/i);
  if (tm) total = parseNum(tm[1]);
  else total = round2(lineItems.reduce((s, li) => s + li.amount, 0));

  // sanity: line items should sum to total
  const sum = round2(lineItems.reduce((s, li) => s + li.amount, 0));
  if (total != null && Math.abs(sum - total) > 0.01) {
    warnings.push(`Tổng dòng (${sum}) khác BALANCE DUE (${total})`);
  }

  return { vendor, invoiceNumber, date, dueDate, container, lineItems, total, warnings };
}

function parseNum(s) { return parseFloat(String(s).replace(/,/g, '')); }
function round2(n) { return Math.round(n * 100) / 100; }

/* -------- Account matching -------- */

function normalizeName(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

// similarity 0..1 between a bill description and an account name
function scoreMatch(a, b) {
  const na = normalizeName(a), nb = normalizeName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const ta = new Set(na.split(' ')), tb = new Set(nb.split(' '));
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  const union = new Set([...ta, ...tb]).size;
  let score = inter / union; // Jaccard on tokens
  if (na.includes(nb) || nb.includes(na)) score = Math.max(score, 0.85);
  return score;
}

/**
 * Resolve a bill line description to a QuickBooks account.
 * Priority: remembered mapping > exact name match > best fuzzy suggestion.
 * @param {string} description
 * @param {Array<{name,path}>} accounts
 * @param {Object<string,string>} mappings  normalized description -> account path
 * @returns {{account:string|null, matchType:'mapping'|'exact'|'suggested'|'none', score:number, suggestions:Array}}
 */
export function resolveAccount(description, accounts = [], mappings = {}) {
  const key = normalizeName(description);
  if (mappings[key]) {
    return { account: mappings[key], matchType: 'mapping', score: 1, suggestions: [] };
  }
  const exact = accounts.find(a => normalizeName(a.name) === key || normalizeName(a.path) === key);
  if (exact) return { account: exact.path, matchType: 'exact', score: 1, suggestions: [] };

  const ranked = accounts
    .map(a => ({ path: a.path, name: a.name, score: scoreMatch(description, a.name) }))
    .sort((x, y) => y.score - x.score)
    .slice(0, 5);
  const best = ranked[0];
  if (best && best.score >= 0.5) {
    return { account: best.path, matchType: 'suggested', score: best.score, suggestions: ranked };
  }
  return { account: null, matchType: 'none', score: best ? best.score : 0, suggestions: ranked };
}

/** Add N days to a MM/DD/YYYY date, returning MM/DD/YYYY (''= if unparseable). */
function addDays(mdy, days) {
  const m = String(mdy || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return '';
  const d = new Date(Number(m[3]), Number(m[1]) - 1, Number(m[2]));
  d.setDate(d.getDate() + days);
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${d.getFullYear()}`;
}

/** Normalize a date to MM/DD/YYYY (QuickBooks-friendly). */
function normalizeDate(s) {
  const m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (!m) return s;
  let [, mo, d, y] = m;
  if (y.length === 2) y = '20' + y;
  return `${mo.padStart(2, '0')}/${d.padStart(2, '0')}/${y}`;
}

/* -------- Special line rules: split "CBP Duty & Fee subject to liquidation" -------- */

const CBP_PARTS = [
  { label: 'Sect 122', names: ['Sect 122 duty', 'Sect 122'] },
  { label: 'Merchandise Processing Fee', names: ['Merchandise Processing Fee'] },
  { label: 'Harbor Maintenance Fee', names: ['Harbor Maintenance Fee'] },
];

function findAccountPath(accounts, names) {
  for (const n of names) {
    const hit = accounts.find(a => normalizeName(a.name) === normalizeName(n));
    if (hit) return hit.path;
  }
  return null;
}

/** Detect a CBP "subject to liquidation" line. */
export function isCbpSplitLine(description) {
  return /subject to liquidation/i.test(description || '');
}

/**
 * Accounts that belong to the CBP total even though they arrive as extra lines added
 * by hand (not one of the 3 pre-mapped sub-lines): Prepaid Duty, and NTE52 — which is
 * used in place of Sect 122 duty. Their amounts count toward the split group's target.
 */
const CBP_EXTRA_NAMES = ['Prepaid Duty', 'NTE52'];

export function isCbpExtraAccount(account) {
  // spaces dropped as well, so "NTE 52" / "NTE-52" match "NTE52"
  const squash = s => normalizeName(s).replace(/ /g, '');
  const leaf = squash(String(account || '').split(':').pop());
  return !!leaf && CBP_EXTRA_NAMES.some(n => squash(n) === leaf);
}

/**
 * Expand any CBP line into 3 pre-mapped sub-lines (Sect 122 / MPF / HMF),
 * amounts left at 0 for manual entry, tagged with a shared splitId and the
 * original total so the UI can enforce sum(sub-lines) === original amount.
 */
export function expandSplits(lineItems, accounts = [], mkId = () => 'cbp') {
  const out = [];
  for (const li of lineItems) {
    if (isCbpSplitLine(li.description)) {
      const id = mkId();
      const total = round2(Number(li.amount) || 0);
      for (const part of CBP_PARTS) {
        out.push({
          description: `${li.description} → ${part.label}`,
          account: findAccountPath(accounts, part.names) || `Merchandise Clearing Fee:${part.label}`,
          amount: 0,
          matchType: 'exact',
          splitId: id,
          splitTotal: total,
          splitLabel: part.label,
          splitDesc: li.description, // original line description (for item-mode collapse)
          splitQty: li.qty,          // original qty/rate (kept for item-mode collapse)
          splitRate: li.rate,
        });
      }
    } else {
      out.push(li);
    }
  }
  return out;
}

/** Increment the trailing number of an invoice code, preserving prefix/width (INV-1009 -> INV-1010). */
export function incrementInvNo(s) {
  const m = String(s || '').match(/^(.*?)(\d+)(\D*)$/);
  if (!m) return s ? s + '1' : '1';
  const [, pre, num, suf] = m;
  return pre + String(Number(num) + 1).padStart(num.length, '0') + suf;
}

/**
 * Generate an Invoice (AR) IIF from item-mode (Bill Service) bills — the sell-side
 * mirror: A/R debit, item lines credit the income account (Logistic Clearance),
 * same amounts (pass-through), class like Bill Service. Uses each bill's invNo/invCustomer.
 */
export function generateInvoiceIIF(bills, opts = {}) {
  const ar = opts.arAccount || 'Accounts Receivable';
  const income = opts.incomeAccount || 'Logistic Clearance';
  const por = (opts.por || '').trim();
  const custMap = opts.custMap || {}; // display name -> { billName, address }
  const parentOf = (b) => (b.parentClass !== undefined && b.parentClass !== null) ? b.parentClass : por;
  const selected = bills.filter(b => isItemMode(parentOf(b)));

  const out = [];
  out.push(['!TRNS', 'TRNSID', 'TRNSTYPE', 'DATE', 'ACCNT', 'NAME', 'CLASS', 'AMOUNT', 'DOCNUM', 'MEMO', 'CLEAR', 'TOPRINT', 'DUEDATE', 'TERMS'].join('\t'));
  out.push(['!SPL', 'SPLID', 'TRNSTYPE', 'DATE', 'ACCNT', 'NAME', 'CLASS', 'AMOUNT', 'DOCNUM', 'MEMO', 'CLEAR', 'QNTY', 'PRICE', 'INVITEM', 'TAXABLE'].join('\t'));
  out.push(['!ENDTRNS'].join('\t'));

  for (const b of selected) {
    const date = b.date || '';
    const cust = b.invCustomer || ''; // QuickBooks customer = the "Customer" (web display) name
    const doc = b.invNo || '';
    const cls = billClassOf(b, por);
    const lines = collapseSplits(b.lineItems).filter(li => li.amount != null && !isNaN(li.amount));
    const total = round2(lines.reduce((s, l) => s + Number(l.amount), 0));

    // TRNS = A/R line (positive), NAME = customer.
    out.push(['TRNS', '', 'INVOICE', date, ar, cust, cls, total.toFixed(2), doc, '', 'N', 'N', '', ''].join('\t'));
    for (const li of lines) {
      const q = li.qty != null ? String(li.qty) : '';
      const p = li.rate != null ? Number(li.rate).toFixed(2) : '';
      // income line: negative (credit), same item/qty/price, detail -> MEMO
      out.push(['SPL', '', 'INVOICE', date, income, '', cls, (-Number(li.amount)).toFixed(2), '', li.description || '', 'N', q, p, b.item || '', 'N'].join('\t'));
    }
    out.push('ENDTRNS');
  }
  return out.join('\r\n') + '\r\n';
}

/**
 * Extract the CBP figures from a 7501 entry summary's text lines.
 *
 * Layout, from a real form (CBP Form 7501 (02/26)):
 *
 *   001 PRDTS OF VIETNAM, NTE 52                   <- tariff label, no amount on it
 *   9903.05.84 12.5% $7,865.00                     <- its duty, one line BELOW
 *   A552-801-082 (19958.26) $0.84/KG $16,764.94    <- AD/CVD case line
 *   499 - Merchandise Processing Fee 0.3464% $217.95
 *   501 - Harbor Maintenance Fee 0.1250% $78.65
 *   012 - AD $16,764.94 $7,865.00                  <- fee summary; block 41 bleeds in
 *
 * Two consequences:
 *  - a tariff label may carry its amount on the next line, and the right-most value
 *    on that line is the duty  -> amtBelow()
 *  - a fee-summary row ends with a value from the neighbouring column, so the amount
 *    to take is the one right AFTER the code -> amtAfter()
 *
 * Each text line feeds at most one figure (`claimed`), because the same line can match
 * several patterns: the NTE 52 duty sits on a 9903.* line, which is also how a
 * Sect 122 duty is reported.
 * @param {string[]} lines
 * @returns {{sect122:?number, nte52:?number, prepaidDuty:?number, mpf:?number, hmf:?number, container:?string, containers:string[]}}
 */
export function parseCbpFigures(lines) {
  // (?!\d) keeps a rate like "0.3464%" from being read as the amount 0.34
  const amountsOn = (ln) => (String(ln).match(/[\d,]+\.\d{2}(?!\d)/g) || []).map(parseNum);
  const claimed = new Set();

  // Right-most amount on the label line; if it has none, on the nearest of the next
  // `span` lines (the 7501 prints a tariff line's duty under its description).
  const amtBelow = (patterns, span = 0) => {
    for (let i = 0; i < lines.length; i++) {
      if (claimed.has(i) || !patterns.some(p => p.test(lines[i]))) continue;
      const own = amountsOn(lines[i]);
      if (own.length) { claimed.add(i); return own[own.length - 1]; }
      for (let j = i + 1; j <= Math.min(lines.length - 1, i + span); j++) {
        if (claimed.has(j)) continue;
        const a = amountsOn(lines[j]);
        if (a.length) { claimed.add(i); claimed.add(j); return a[a.length - 1]; }
      }
    }
    return null;
  };

  // First amount AFTER the matched label on the same line.
  const amtAfter = (patterns) => {
    for (let i = 0; i < lines.length; i++) {
      if (claimed.has(i)) continue;
      for (const p of patterns) {
        const m = lines[i].match(p);
        if (!m) continue;
        const a = amountsOn(lines[i].slice(m.index + m[0].length));
        if (a.length) { claimed.add(i); return a[0]; }
      }
    }
    return null;
  };

  // Order = priority. NTE 52 and AD claim their lines first so the Sect 122 fallback
  // (a bare 9903.* HTSUS line) cannot swallow an amount that belongs to them.
  const nte52 = amtBelow([/\bNTE\s*-?\s*52\b/i], 1);
  // code 012 = AD in the Other Fee Summary; else the AD/CVD case line (block 33B)
  const prepaidDuty = amtAfter([/\b0*12\s*[-–]\s*AD\b/i])
    ?? amtBelow([/\bA\s*-?\s*\d{3}\s*-\s*\d{3}\b/], 1);
  const sect122 = amtBelow([/sect(?:ion)?\s*122/i, /9903\.\d/], 1);
  const mpf = amtBelow([/merchandise\s+processing\s+fee/i, /\b499\s*[-–]\s*MPF\b/i, /\bMPF\b/], 0);
  const hmf = amtBelow([/harbor\s+maintenance\s+fee/i, /\b501\s*[-–]\s*HMF\b/i, /\bHMF\b/], 0);

  // container number(s): ISO format = 4 letters + 7 digits (e.g. TTNU8382119)
  const containers = [...new Set((lines.join(' ').match(/\b[A-Z]{4}\d{7}\b/g) || []))];
  return { sect122, nte52, prepaidDuty, mpf, hmf, container: containers[0] || null, containers };
}

/**
 * Item mode = bill recorded by ITEM (not expense account): when the class
 * parent is "CSM Service" or blank. Otherwise (POR...) it's account-based.
 */
export function isItemMode(parent) {
  const p = String(parent || '').trim();
  return p === '' || /^csm service$/i.test(p);
}

/**
 * CLASS of a bill. `classOverride` (typed by hand in the Bill Expense table) wins —
 * including an empty string, which means "no class". Otherwise it is derived as
 * `<parent class>:<container>`, the parent defaulting to the session POR.
 */
export function billClassOf(b, por) {
  if (b && b.classOverride !== undefined && b.classOverride !== null) return String(b.classOverride).trim();
  const parent = (b && b.parentClass !== undefined && b.parentClass !== null) ? b.parentClass : String(por || '').trim();
  return [parent, b && b.container].filter(Boolean).join(':');
}

/**
 * Collapse CBP split groups back into a single line (item mode doesn't split):
 * one line per splitId using the original description + total. Non-split lines pass through.
 */
export function collapseSplits(lineItems) {
  const out = [], seen = new Set();
  // Prepaid Duty / NTE52 lines are already inside splitTotal, so they'd double up here.
  const hasSplit = (lineItems || []).some(li => li.splitId);
  for (const li of lineItems || []) {
    if (hasSplit && !li.splitId && isCbpExtraAccount(li.account)) continue;
    if (li.splitId) {
      if (seen.has(li.splitId)) continue;
      seen.add(li.splitId);
      out.push({
        description: li.splitDesc || String(li.description || '').replace(/\s*→.*$/, ''),
        amount: li.splitTotal != null ? li.splitTotal : li.amount,
        qty: li.splitQty,
        rate: li.splitRate,
      });
    } else {
      out.push(li);
    }
  }
  return out;
}

/**
 * Generate one IIF file body for one or more bills.
 * Each bill = a BILL transaction: TRNS (A/P, negative) + one SPL per line item.
 * @param {Array} bills  array of parsed bills (may include user edits)
 * @param {object} opts  { apAccount }
 */
export function generateIIF(bills, opts = {}) {
  const ap = opts.apAccount || 'Accounts Payable';
  const itemAccount = opts.itemAccount || 'Logistic Clearance'; // account behind item-mode lines
  const por = (opts.por || '').trim();
  const mode = opts.mode === 'service' ? 'service' : 'expense';
  const parentOf = (b) => (b.parentClass !== undefined && b.parentClass !== null) ? b.parentClass : por;
  const selected = bills.filter(b => isItemMode(parentOf(b)) === (mode === 'service'));

  const out = [];
  if (mode === 'service') {
    // Bill Service (items): SPL adds QNTY/PRICE/INVITEM. A/P still on TRNS ("Accounts Payable").
    out.push(['!TRNS', 'TRNSID', 'TRNSTYPE', 'DATE', 'ACCNT', 'NAME', 'CLASS', 'AMOUNT', 'DOCNUM', 'MEMO', 'CLEAR', 'TOPRINT', 'ADDR5', 'DUEDATE', 'TERMS'].join('\t'));
    out.push(['!SPL', 'SPLID', 'TRNSTYPE', 'DATE', 'ACCNT', 'NAME', 'CLASS', 'AMOUNT', 'DOCNUM', 'MEMO', 'CLEAR', 'QNTY', 'PRICE', 'INVITEM', 'REIMBEXP', 'SERVICEDATE'].join('\t'));
  } else {
    // Bill Expense (accounts): matches the proven Intuit IIF Kit "Bill.iif" layout.
    out.push(['!TRNS', 'TRNSID', 'TRNSTYPE', 'DATE', 'ACCNT', 'NAME', 'CLASS', 'AMOUNT', 'DOCNUM', 'MEMO', 'CLEAR', 'TOPRINT', 'ADDR5', 'DUEDATE', 'TERMS'].join('\t'));
    out.push(['!SPL', 'SPLID', 'TRNSTYPE', 'DATE', 'ACCNT', 'NAME', 'CLASS', 'AMOUNT', 'DOCNUM', 'MEMO', 'CLEAR', 'QNTY', 'REIMBEXP', 'SERVICEDATE', 'OTHER2'].join('\t'));
  }
  out.push(['!ENDTRNS'].join('\t'));

  for (const b of selected) {
    const date = b.date || '';
    const name = b.vendor || '';
    const doc = b.invoiceNumber || '';
    const cls = billClassOf(b, por);

    const lines = mode === 'service'
      ? collapseSplits(b.lineItems).filter(li => li.amount != null && !isNaN(li.amount))
      : (b.lineItems || []).filter(li => li.account && li.amount != null);
    const total = round2(lines.reduce((s, l) => s + Number(l.amount), 0));

    // TRNS = A/P line — carries the bill-level CLASS + DUEDATE (bill date + 10 days).
    // SPL NAME stays blank — on a BILL that field is Customer:Job, not the vendor.
    const dueDate = addDays(date, 10);
    out.push(['TRNS', '', 'BILL', date, ap, name, cls, (-total).toFixed(2), doc, '', 'N', 'N', '', dueDate, ''].join('\t'));
    for (const li of lines) {
      if (mode === 'service') {
        const q = li.qty != null ? String(li.qty) : '';
        const p = li.rate != null ? Number(li.rate).toFixed(2) : '';
        out.push(['SPL', '', 'BILL', date, itemAccount, '', cls, Number(li.amount).toFixed(2), '', li.description || '', 'N', q, p, b.item || '', 'NOTHING', '0/0/0'].join('\t'));
      } else {
        out.push(['SPL', '', 'BILL', date, li.account, '', cls, Number(li.amount).toFixed(2), '', '', 'N', '', 'NOTHING', '0/0/0', ''].join('\t'));
      }
    }
    out.push('ENDTRNS');
  }
  return out.join('\r\n') + '\r\n';
}
