// Statement formatter: converts system-generated RAW statements into the
// fixed-width layout the processor expects. Pure logic, no DOM, no Tauri.

// ---------------------------------------------------------------------------
// Templates. Edit the narration strings here if the processor ever changes.
// `{tail}` is the "/UBA2026"-style suffix, taken from the raw statement.
// ---------------------------------------------------------------------------
export const TYPES = {
  ONLINE: {
    key: 'ONLINE',
    label: 'TAX ONLINE',
    title: 'TAX ONLINE',
    narration: 'TRF TAX ONLINE - FV RFA DOMESTIC{tail}',
  },
  CUSTOMS: {
    key: 'CUSTOMS',
    label: 'TAX CUSTOMS',
    title: 'TAX CUSTOMS',
    narration: 'TRF TAX CUSTOMS - FV RFA CUSTOMS{tail}',
  },
  APF: {
    key: 'APF',
    label: 'TAX APF',
    title: 'TAX APF',
    // Reproduced exactly as in the 10-12-2026 APF sample.
    narration: 'TRF TAX ONLINE - FV FRA APF{tail}',
  },
};

// Fixed layout (0-based columns; "end" = exclusive right edge of a number)
const COL = {
  ref12: 51,
  title: 51,
  debitEnd: 84,
  creditEnd: 106,
  balanceEnd: 127,
  headerOpeningEnd: 84,
  headerClosingEnd: 107,
};

const BANK_CODE = '5901';
const ACCOUNT_LEN = 13;

// ---------------------------------------------------------------------------
// Line builder: places text at fixed columns and records parts for colouring.
// ---------------------------------------------------------------------------
class Line {
  constructor() {
    this.text = '';
    this.parts = [];
  }
  _put(start, str, cls) {
    // Fields sit at fixed columns; if a long value would overlap the previous
    // field, push it right by one space so values never merge.
    const minStart = this.text.length && start < this.text.length ? this.text.length + 1 : start;
    const s = Math.max(start, minStart);
    this.text += ' '.repeat(s - this.text.length) + str;
    this.parts.push({ s, e: s + str.length, cls });
    return this;
  }
  left(col, str, cls) {
    return this._put(col, str, cls);
  }
  right(end, str, cls) {
    return this._put(end - str.length, str, cls);
  }
}

// ---------------------------------------------------------------------------
// Renderers (exported so tests can re-render the sample files)
// ---------------------------------------------------------------------------
export function dayOfYear(yyyymmdd) {
  const y = +yyyymmdd.slice(0, 4), m = +yyyymmdd.slice(4, 6), d = +yyyymmdd.slice(6, 8);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86400000) + 1;
}

export function renderHeader({ date, account, title, opening, closing }) {
  const serial = String(dayOfYear(date)).padStart(3, '0');
  const id = (serial + BANK_CODE + account).padStart(39, '0');
  return new Line()
    .left(0, date, 'date')
    .left(8, id, 'id')
    .left(COL.title, title, 'title')
    .right(COL.headerOpeningEnd, String(opening), 'amount')
    .right(COL.headerClosingEnd, String(closing), 'balance');
}

export function renderBF({ date, opening }) {
  return new Line()
    .left(0, date + '0000 B/F...', 'bf')
    .left(COL.ref12, '000000000000', 'dim')
    .right(COL.debitEnd, '000', 'dim')
    .right(COL.creditEnd, '000', 'dim')
    .right(COL.balanceEnd, String(opening), 'balance');
}

export function renderCredit({ date, ref, ref12, amount, balance }) {
  return new Line()
    .left(0, date, 'date')
    .left(8, 'ZCZ', 'credit')
    .left(12, ref, 'ref')
    .left(COL.ref12, ref12, 'ref2')
    .right(COL.debitEnd, '000', 'dim')
    .right(COL.creditEnd, String(amount), 'amount')
    .right(COL.balanceEnd, String(balance), 'balance');
}

export function renderDebit({ date, narration, amount, balance }) {
  // narration starts with "TRF" which sits in the code position
  return new Line()
    .left(0, date, 'date')
    .left(8, narration, 'debit')
    .right(COL.debitEnd, String(amount), 'amount')
    .right(COL.creditEnd, '000', 'dim')
    .right(COL.balanceEnd, String(balance), 'balance');
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------
export function detectType(rawText) {
  const first = firstContentLine(rawText);
  if (!first) return null;
  if (/RFA\s+APF|TAX\s+APF/i.test(first)) return 'APF';
  if (/RFA\s+CUSTOMS|TAX\s+CUSTOMS/i.test(first)) return 'CUSTOMS';
  if (/TAX\s+ONLINE/i.test(first)) return 'ONLINE';
  return null;
}

function splitLines(text) {
  return text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
}
function firstContentLine(text) {
  return splitLines(text).find((l) => l.trim() !== '') || '';
}
const num = (s) => Number(s);
const isDigits = (s) => /^\d+$/.test(s);

function parseHeader(line) {
  const m = line.match(/^(\d{8})\s*([\d ]+?)\s+((?:RFA|TAX)\s.*?)\s+(\d+)\s+(\d+)\s*$/);
  if (!m) return null;
  const digits = m[2].replace(/ /g, '');
  if (digits.length < ACCOUNT_LEN) return null;
  return {
    date: m[1],
    account: digits.slice(-ACCOUNT_LEN),
    rawTitle: m[3].trim(),
    opening: num(m[4]),
    closing: num(m[5]),
  };
}

function parseRow(line, type) {
  const m = line.match(/^(\d{8})\s?(TRCR|TRDR)\s+(.*?)\s*$/);
  if (!m) return null;
  const toks = m[3].split(/\s+/);
  const amounts = toks.slice(-3);
  if (amounts.length < 3 || !amounts.every(isDigits)) return null;
  const middle = toks.slice(0, -3);
  const [a, b, bal] = amounts.map(num);
  // Column order differs: TAX ONLINE raw = credit|debit|balance, others = debit|credit|balance
  const credit = type === 'ONLINE' ? a : b;
  const debit = type === 'ONLINE' ? b : a;
  return {
    date: m[1],
    kind: m[2] === 'TRCR' ? 'credit' : 'debit',
    middle,
    credit,
    debit,
    balance: bal,
    source: line,
  };
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------
export function formatStatement(rawText, opts = {}) {
  const warnings = [];
  const errors = [];
  const result = { type: null, text: '', lines: [], summary: null, warnings, errors, fileName: null };

  const lines = splitLines(rawText).filter((l) => l.trim() !== '');
  if (!lines.length) {
    errors.push('Nothing to format: the input is empty.');
    return result;
  }

  const type = opts.type || detectType(rawText);
  if (!type || !TYPES[type]) {
    errors.push('Could not tell which statement this is (expected RFA APF, RFA CUSTOMS or TAX ONLINE in the header). Pick a type above.');
    return result;
  }
  result.type = type;
  const tpl = TYPES[type];

  const head = parseHeader(lines[0]);
  if (!head) {
    errors.push('The first line does not look like a statement header.');
    return result;
  }
  const detected = detectType(lines[0]);
  if (detected && detected !== type) {
    warnings.push(`The header says ${TYPES[detected].label} but ${tpl.label} was applied.`);
  }

  const out = [];
  out.push(renderHeader({ date: head.date, account: head.account, title: tpl.title, opening: head.opening, closing: head.closing }));
  out.push(renderBF({ date: head.date, opening: head.opening }));

  let prev = head.opening;
  let credits = 0, creditTotal = 0, debits = 0, debitTotal = 0;
  let bfSeen = false;

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const n = i + 1;

    if (/B\/F\.\.\./.test(line)) {
      bfSeen = true;
      const last = line.trim().split(/\s+/).pop();
      if (isDigits(last) && num(last) !== head.opening) warnings.push(`Line ${n}: B/F balance ${last} differs from the header opening balance ${head.opening}.`);
      continue; // always regenerated
    }

    const row = parseRow(line, type);
    if (!row) {
      warnings.push(`Line ${n} was not recognised and was left out: "${line.trim().slice(0, 60)}"`);
      continue;
    }
    if (row.date !== head.date) warnings.push(`Line ${n}: date ${row.date} differs from the header date ${head.date}.`);

    if (row.kind === 'credit') {
      let ref, ref12;
      const mid = row.middle.filter((t) => t !== 'PRN:');
      if (mid.length < 2) { warnings.push(`Line ${n}: credit line is missing its reference and was left out.`); continue; }
      ref = mid[0].replace(/\/[A-Za-z]+$/, '');
      ref12 = mid[mid.length - 1];
      if (type !== 'ONLINE' && ref.slice(0, 12) !== ref12) warnings.push(`Line ${n}: reference ${ref12} is not the first 12 digits of ${ref}.`);
      if (row.debit !== 0) warnings.push(`Line ${n}: credit line also carries a debit amount (${row.debit}).`);
      if (prev + row.credit !== row.balance) warnings.push(`Line ${n}: balance ${row.balance} does not equal ${prev} + ${row.credit}.`);
      credits++; creditTotal += row.credit;
      out.push(renderCredit({ date: row.date, ref, ref12, amount: row.credit, balance: row.balance }));
    } else {
      const tail = (row.source.match(/\/UBA\d{4}/) || [`/UBA${head.date.slice(0, 4)}`])[0];
      const narration = tpl.narration.replace('{tail}', tail);
      if (row.credit !== 0) warnings.push(`Line ${n}: debit line also carries a credit amount (${row.credit}).`);
      if (prev - row.debit !== row.balance) warnings.push(`Line ${n}: balance ${row.balance} does not equal ${prev} - ${row.debit}.`);
      debits++; debitTotal += row.debit;
      out.push(renderDebit({ date: row.date, narration, amount: row.debit, balance: row.balance }));
    }
    prev = row.balance;
  }

  if (!bfSeen) {
    // TAX ONLINE raw statements have no B/F line; it is generated from the header.
  }
  if (prev !== head.closing) warnings.push(`Last balance ${prev} does not match the header closing balance ${head.closing}.`);
  if (credits + debits === 0) warnings.push('No transaction lines were found.');

  result.lines = out.map((l) => ({ text: l.text, parts: l.parts }));
  result.text = out.map((l) => l.text).join('\r\n') + '\r\n';
  result.summary = {
    date: head.date,
    account: head.account,
    opening: head.opening,
    closing: head.closing,
    credits, creditTotal, debits, debitTotal,
    lineCount: out.length,
  };
  result.fileName = `${head.date.slice(6, 8)}-${head.date.slice(4, 6)}-${head.date.slice(0, 4)}-${head.account}.txt`;
  return result;
}
