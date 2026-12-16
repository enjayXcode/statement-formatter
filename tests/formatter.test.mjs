import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import { formatStatement, detectType, renderHeader, renderBF, renderCredit, renderDebit } from '../src/formatter.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const files = readdirSync(dir);
const read = (f) => readFileSync(path.join(dir, f), 'utf8');
const sampleFiles = files.filter((f) => f.includes('SAMPLE'));
const rawFiles = files.filter((f) => f.includes('RAW'));
const norm = (t) => t.replace(/\r\n/g, '\n').replace(/\s+$/, '');

let pass = 0, fail = 0;
const test = (name, fn) => {
  try { fn(); pass++; console.log('  ok   ', name); }
  catch (e) { fail++; console.log('  FAIL ', name, '\n       ', e.message.split('\n').slice(0, 14).join('\n        ')); }
};

// Parse a SAMPLE file back into field values, then re-render with the renderers.
function rerenderSample(text) {
  const lines = text.replace(/\r/g, '').split('\n').filter((l) => l.trim());
  const out = [];
  const h = lines[0].match(/^(\d{8})(\d{39})\s+(.+?)\s+(\d+)\s+(\d+)$/);
  const date = h[1];
  out.push(renderHeader({ date, account: h[2].slice(-13), title: h[3], opening: +h[4], closing: +h[5] }).text);
  for (const l of lines.slice(1)) {
    if (l.includes('B/F...')) {
      out.push(renderBF({ date, opening: +l.trim().split(/\s+/).pop() }).text);
    } else if (l.slice(8, 11) === 'ZCZ') {
      const t = l.slice(12).trim().split(/\s+/);
      const nums = l.trim().split(/\s+/);
      const ref12 = l.slice(51, 63).trim();
      const refText = l.slice(12, 51).trim(); // may contain "DTD 05.12.2026"
      out.push(
        renderCredit({ date, ref: refText, ref12, amount: +nums[nums.length - 2], balance: +nums[nums.length - 1] }).text,
      );
    } else {
      const nums = l.trim().split(/\s+/);
      const narration = l.slice(8, 70).trim();
      const narr = narration.replace(/\s+\d+\s+\d+\s+\d+$/, '');
      out.push(renderDebit({ date, narration: narr.replace(/\s+\d+$/, '').replace(/\s+\d+$/, ''), amount: +nums[nums.length - 3], balance: +nums[nums.length - 1] }).text);
    }
  }
  return out.join('\n');
}

console.log('\nRenderers reproduce the sample files exactly');
for (const f of sampleFiles) {
  test(f, () => assert.equal(rerenderSample(read(f)), norm(read(f))));
}

console.log('\nDetection');
test('RFA CUSTOMS -> CUSTOMS', () => assert.equal(detectType(read(rawFiles.find((f) => f.includes('1365871309653')))), 'CUSTOMS'));
test('RFA APF -> APF', () => assert.equal(detectType(read(rawFiles.find((f) => f.includes('4356783256436')))), 'APF'));
test('TAX ONLINE -> ONLINE', () => assert.equal(detectType(read(rawFiles.find((f) => f.includes('6076466521234')))), 'ONLINE'));

console.log('\nRaw files format cleanly');
for (const f of rawFiles) {
  const r = formatStatement(read(f));
  test(`${f}: no errors or warnings`, () => {
    assert.deepEqual(r.errors, []);
    assert.deepEqual(r.warnings, []);
  });
  test(`${f}: fixed column positions`, () => {
    const lines = r.text.split('\r\n').filter(Boolean);
    assert.equal(lines.length, r.summary.lineCount);
    lines.forEach((l, i) => {
      if (i === 0) { assert.equal(l.length, 107); assert.ok(/^\d{8}\d{39}/.test(l)); return; }
      assert.equal(l.length, 127, `line ${i + 1} width ${l.length}`);
      assert.equal(l[83] !== ' ', true, `line ${i + 1} debit col end`);
      assert.equal(l[105] !== ' ', true, `line ${i + 1} credit col end`);
      assert.equal(l[126] !== ' ', true, `line ${i + 1} balance col end`);
    });
  });
}

console.log('\nSpot checks against the raw data');
{
  const online = formatStatement(read(rawFiles.find((f) => f.includes('6076466521234'))));
  const L = online.text.split('\r\n');
  test('ONLINE header', () => assert.equal(L[0], '20261215000000000000000000034959016076466521234    TAX ONLINE               68477218              320107317'));
  test('ONLINE B/F', () => assert.equal(L[1], '202612150000 B/F...                                000000000000                  000                   000             68477218'));
  test('ONLINE first credit', () => assert.equal(L[2], '20261215ZCZ 212611030544                           202612150952                  000                211940             68689158'));
  test('ONLINE debit', () => assert.equal(L[3], '20261215TRF TAX ONLINE - FV RFA DOMESTIC/UBA2026                            68477218                   000               211940'));
  test('ONLINE file name', () => assert.equal(online.fileName, '15-12-2026-6076466521234.txt'));
  test('ONLINE totals', () => { assert.equal(online.summary.credits, 15); assert.equal(online.summary.debits, 1); });

  // Check tokens and the right-hand end column of each number instead of hand-typed spacing.
  const cols = (l) => [...l.matchAll(/\S+(?: \S+)*/g)].map((m) => [m[0], m.index + m[0].length]);
  const cust = formatStatement(read(rawFiles.find((f) => f.includes('1365871309653'))));
  const C = cust.text.split('\r\n');
  test('CUSTOMS header', () => assert.deepEqual(cols(C[0]), [['20261215000000000000000000034959011365871309653', 47], ['TAX CUSTOMS', 62], ['108814054', 84], ['37808633', 107]]));
  test('CUSTOMS debit', () => assert.deepEqual(cols(C[2]), [['20261215TRF TAX CUSTOMS - FV RFA CUSTOMS/UBA2026', 48], ['108814054', 84], ['000', 106], ['0', 127]]));
  test('CUSTOMS credit', () => assert.deepEqual(cols(C[3]), [['20261215ZCZ 9726990013450', 25], ['972699001345', 63], ['000', 84], ['3372933', 106], ['3372933', 127]]));

  const apf = formatStatement(read(rawFiles.find((f) => f.includes('4356783256436'))));
  const A = apf.text.split('\r\n');
  test('APF header', () => assert.deepEqual(cols(A[0]), [['20261215000000000000000000034959014356783256436', 47], ['TAX APF', 58], ['1066880', 84], ['600120', 107]]));
  test('APF debit', () => assert.deepEqual(cols(A[3]), [['20261215TRF TAX ONLINE - FV FRA APF/UBA2026', 43], ['1066880', 84], ['000', 106], ['66680', 127]]));
}

console.log('\nEdge cases');
test('empty input', () => assert.ok(formatStatement('   \n').errors.length));
test('garbage input', () => assert.ok(formatStatement('hello world').errors.length));
test('LF-only and CRLF input give the same output', () => {
  const t = read(rawFiles[0]);
  assert.equal(formatStatement(t.replace(/\r\n/g, '\n')).text, formatStatement(t).text);
});
test('altered balance is flagged', () => {
  const t = read(rawFiles.find((f) => f.includes('4356783256436'))).replace('133360', '133361');
  assert.ok(formatStatement(t).warnings.length > 0);
});
test('output ends with exactly one CRLF', () => {
  const t = formatStatement(read(rawFiles[0])).text;
  assert.ok(t.endsWith('\r\n') && !t.endsWith('\r\n\r\n'));
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
