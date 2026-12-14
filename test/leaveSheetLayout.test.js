const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const SHEETS_FILE = path.join(__dirname, '../src/utils/sheets.js');
const HANDLER_FILE = path.join(__dirname, '../src/handlers/leaveHandler.js');
const LEAVE_SHEET_ID = 317;
const EMPLOYEE_SHEET_ID = 901;
const HEADER = ['Submitted At', 'Employee Name', 'Slack User ID', 'Leave Type', 'Start Date', 'End Date',
  'Total Days', 'Status', 'Notes', 'Attachments', 'Request ID', 'Direct Manager Approval',
  'Department Head Approval', 'Final Acknowledgement', 'Delivery Date', 'Return Date', 'Day Basis'];
const EMPLOYEE = ['Fictional Employee', 'UFICTEMP', 'UFICTMANAGER', 21, 6, 15, 2, 0,
  'NO', 'NO', 'Analyst', 'Operations', '', '', 'NO', '', '', '', 'Occupied S: preserve', 0, 'YES'];
const copy = (value) => structuredClone(value);

function record(requestId, changes = {}) {
  return {
    submittedAt: '2026-11-12T08:00:00.000Z', employeeName: 'Fictional Employee', slackUserId: 'UFICTEMP',
    leaveType: 'Annual', startDate: '2026-11-15', endDate: '2026-11-16', totalDays: 2,
    status: 'Pending', notes: 'Confidential fictional notes', attachmentUrls: '', requestId,
    directManagerApproval: '', departmentHeadApproval: '', finalAcknowledgement: '',
    deliveryDate: '', returnDate: '', dayBasis: 'Working', ...changes,
  };
}

function cells(request) {
  return [request.submittedAt, request.employeeName, request.slackUserId, request.leaveType,
    request.startDate, request.endDate, request.totalDays, request.status, request.notes,
    request.attachmentUrls, request.requestId, request.directManagerApproval,
    request.departmentHeadApproval, request.finalAcknowledgement, request.deliveryDate,
    request.returnDate, request.dayBasis];
}

function place(row, offset, request) {
  const result = [...row];
  cells(request).forEach((value, index) => { result[offset + index] = value; });
  return Array.from(result, (value) => value ?? '');
}

function sharedRow(original = record('REQ-ORIGINAL'), shifted = record('REQ-SHIFTED')) {
  // Q is both the original day-basis slot and the shifted timestamp. This overlap
  // exists in real sheets: do not "repair" it when constructing the fixture.
  return place(place([], 0, original), 16, shifted);
}

function columnIndex(letters) {
  return [...letters].reduce((value, letter) => value * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}

function parseRange(range) {
  const match = /^(?:'((?:[^']|'')+)'|([^!]+))(?:!([A-Z]+)(\d+)?(?::([A-Z]+)(\d+)?)?)?$/.exec(range);
  assert.ok(match, `Unsupported fake A1 range: ${range}`);
  return {
    title: (match[1] || match[2]).replace(/''/g, "'"),
    startColumn: match[3] ? columnIndex(match[3]) : 0,
    startRow: match[4] ? Number(match[4]) - 1 : 0,
    endColumn: match[5] ? columnIndex(match[5]) + 1 : match[3] ? columnIndex(match[3]) + 1 : Infinity,
    endRow: match[6] ? Number(match[6]) : match[4] && !match[5] ? Number(match[4]) : Infinity,
  };
}

const nonempty = (value) => value !== undefined && value !== null && value !== '';
function trimmedValues(rows) {
  const result = rows.map((row) => {
    const last = row.findLastIndex(nonempty);
    return Array.from(row.slice(0, last + 1), (value) => value ?? '');
  });
  while (result.length && !result[result.length - 1].length) result.pop();
  return result;
}

function createSheetsFake({ leaveRows = [HEADER], employeeRows = [[], EMPLOYEE], casReplyCount } = {}) {
  const grids = new Map([
    ['Leave Requests', copy(leaveRows)], ['Employee Balances', copy(employeeRows)],
  ]);
  const calls = [];
  const formulas = new Map();
  const casCounts = [];
  let readBarrier;
  const sheetTitle = (id) => {
    assert.equal(id, LEAVE_SHEET_ID, 'Only the Leave Requests numeric sheetId may be mutated');
    return 'Leave Requests';
  };
  const log = (method, args) => {
    assert.equal(args.spreadsheetId, 'FICTIONAL-SHEET');
    calls.push({ method, args: copy(args) });
  };
  const gridFor = (title) => {
    assert.ok(grids.has(title), `Unexpected sheet access: ${title}`);
    return grids.get(title);
  };
  const formulaKey = (title, row, column) => `${title}:${row}:${column}`;
  const setCell = (title, row, column, value) => {
    const grid = gridFor(title);
    while (grid.length <= row) grid.push([]);
    while (grid[row].length <= column) grid[row].push('');
    grid[row][column] = value;
    formulas.delete(formulaKey(title, row, column));
  };
  const applyValues = (range, values) => {
    const parsed = parseRange(range);
    assert.ok(Array.isArray(values) && values.length);
    values.forEach((row, rowOffset) => row.forEach((value, columnOffset) => {
      assert.ok(parsed.startRow + rowOffset < parsed.endRow, 'Write exceeds declared rows');
      assert.ok(parsed.startColumn + columnOffset < parsed.endColumn, 'Write exceeds declared columns');
      setCell(parsed.title, parsed.startRow + rowOffset, parsed.startColumn + columnOffset, value);
    }));
  };
  const forbidden = (method) => async (args) => {
    log(method, args);
    assert.fail(`${method} must not be used by layout-safe leave operations`);
  };
  const sheets = { spreadsheets: {
    get: async (args) => {
      log('spreadsheets.get', args);
      assert.equal(args.fields, 'sheets.properties(sheetId,title)');
      // Leave Requests deliberately is not the first tab or sheetId zero.
      return { data: { sheets: [
        { properties: { sheetId: EMPLOYEE_SHEET_ID, title: 'Employee Balances' } },
        { properties: { sheetId: LEAVE_SHEET_ID, title: 'Leave Requests' } },
      ] } };
    },
    values: {
      get: async (args) => {
        log('values.get', args);
        const parsed = parseRange(args.range);
        if (parsed.title === 'Leave Requests') assert.equal(args.range, "'Leave Requests'", 'Read the whole tab, including shifted IDs');
        const rows = gridFor(parsed.title).slice(parsed.startRow, parsed.endRow)
          .map((row) => row.slice(parsed.startColumn, parsed.endColumn));
        // Each read has its own snapshot, just like an HTTP values response.
        const values = copy(trimmedValues(rows));
        if (parsed.title === 'Leave Requests' && readBarrier) {
          const barrier = readBarrier;
          barrier.remaining -= 1;
          if (barrier.remaining === 0) { readBarrier = undefined; barrier.release(); }
          await barrier.promise;
        }
        return { data: values.length ? { values } : {} };
      },
      update: async (args) => {
        log('values.update', args);
        assert.equal(args.valueInputOption, 'RAW');
        applyValues(args.range, args.requestBody.values);
        return { data: {} };
      },
      batchUpdate: async (args) => {
        log('values.batchUpdate', args);
        assert.equal(args.requestBody.valueInputOption, 'RAW');
        assert.ok(args.requestBody.data.length);
        for (const item of args.requestBody.data) applyValues(item.range, item.values);
        return { data: {} };
      },
      append: forbidden('values.append'), clear: forbidden('values.clear'), batchClear: forbidden('values.batchClear'),
    },
    batchUpdate: async (args) => {
      log('spreadsheets.batchUpdate', args);
      const replies = [];
      assert.ok(args.requestBody.requests.length);
      // No await between comparison and replacement / row allocation. Each API
      // request is atomic even when several callers hold stale read snapshots.
      for (const request of args.requestBody.requests) {
        assert.equal(Object.keys(request).length, 1);
        if (request.appendCells) {
          const append = request.appendCells;
          assert.deepEqual(Object.keys(append).sort(), ['fields', 'rows', 'sheetId']);
          assert.equal(append.fields, 'userEnteredValue');
          const title = sheetTitle(append.sheetId);
          const grid = gridFor(title);
          let rowIndex = grid.findLastIndex((row) => row.some(nonempty)) + 1;
          assert.equal(append.rows.length, 1);
          for (const row of append.rows) {
            assert.equal(row.values.length, 17);
            row.values.forEach((cell, column) => {
              assert.deepEqual(Object.keys(cell), ['userEnteredValue']);
              const value = cell.userEnteredValue;
              assert.equal(Object.keys(value).length, 1);
              if (Object.hasOwn(value, 'stringValue')) assert.equal(typeof value.stringValue, 'string');
              else {
                assert.ok(Object.hasOwn(value, 'numberValue'), 'Never submit a formulaValue');
                assert.equal(typeof value.numberValue, 'number');
                assert.ok(Number.isFinite(value.numberValue));
              }
              setCell(title, rowIndex, column, value.stringValue ?? value.numberValue);
            });
            rowIndex += 1;
          }
          replies.push({});
        } else if (request.findReplace) {
          const operation = request.findReplace;
          const title = sheetTitle(operation.range.sheetId);
          assert.equal(operation.matchCase, true);
          assert.equal(operation.matchEntireCell, true);
          assert.equal(operation.searchByRegex, false);
          assert.equal(operation.includeFormulas, false);
          const { startRowIndex, endRowIndex, startColumnIndex, endColumnIndex } = operation.range;
          assert.equal(endRowIndex - startRowIndex, 1, 'CAS must address exactly one physical row');
          assert.equal(endColumnIndex - startColumnIndex, 1, 'CAS must address exactly one status cell');
          let occurrencesChanged = 0;
          for (let row = startRowIndex; row < endRowIndex; row += 1) {
            for (let column = startColumnIndex; column < endColumnIndex; column += 1) {
              if (!formulas.has(formulaKey(title, row, column)) && gridFor(title)[row]?.[column] === operation.find) {
                setCell(title, row, column, operation.replacement);
                occurrencesChanged += 1;
              }
            }
          }
          casCounts.push(occurrencesChanged);
          replies.push({ findReplace: { occurrencesChanged: casReplyCount ?? occurrencesChanged } });
        } else assert.fail(`Forbidden structural operation: ${Object.keys(request).join(', ')}`);
      }
      return { data: { replies } };
    },
  } };
  return {
    sheets, calls, grids, formulas, casCounts,
    writes: () => calls.filter(({ method }) => !['values.get', 'spreadsheets.get'].includes(method)),
    snapshot: () => copy(Object.fromEntries(grids)),
    holdNextLeaveReads(count) {
      assert.ok(!readBarrier);
      let release;
      const promise = new Promise((resolve) => { release = resolve; });
      readBarrier = { remaining: count, promise, release };
    },
    setFormula(rowIndex, columnIndex, formula, displayedValue) {
      setCell('Leave Requests', rowIndex - 1, columnIndex, displayedValue);
      formulas.set(formulaKey('Leave Requests', rowIndex - 1, columnIndex), formula);
    },
  };
}

function loadSheets(options) {
  const fake = createSheetsFake(options);
  const module = { exports: {} };
  const realRequire = createRequire(SHEETS_FILE);
  const google = {
    auth: { GoogleAuth: class {
      constructor(options) {
        assert.deepEqual(copy(options.credentials), {});
        assert.deepEqual(copy(options.scopes), ['https://www.googleapis.com/auth/spreadsheets']);
      }
    } },
    sheets: (options) => { assert.equal(options.version, 'v4'); return fake.sheets; },
  };
  vm.runInNewContext(fs.readFileSync(SHEETS_FILE, 'utf8'), {
    module, exports: module.exports,
    // Only googleapis is mocked. In particular, ./leaveSheetLayout resolves to
    // the actual module relative to sheets.js, not relative to this test file.
    require: (id) => id === 'googleapis' ? { google } : realRequire(id),
    process: { env: { GOOGLE_SPREADSHEET_ID: 'FICTIONAL-SHEET', GOOGLE_SERVICE_ACCOUNT_JSON: '{}' } }, console,
  }, { filename: SHEETS_FILE });
  return { ...fake, api: module.exports };
}

function assertOnlyCellsChanged(h, before, title, rowIndex, changes) {
  const expected = copy(before);
  for (const [column, value] of changes) expected[title][rowIndex - 1][column] = value;
  assert.deepEqual(h.snapshot(), expected, 'No cell moves, clears, neighbor edits, or unrelated balance changes');
}

function pairFixture(offset, changes = {}) {
  const target = record('REQ-TARGET', changes);
  const neighbor = record('REQ-NEIGHBOR', { slackUserId: 'UOTHER', notes: 'Neighbor Pending: preserve' });
  const row = offset === 0 ? sharedRow(target, neighbor) : sharedRow(neighbor, target);
  return [HEADER, [], row, place([], 16, record('REQ-SENTINEL', { slackUserId: 'UOTHER' }))];
}

function batchData(h) {
  return h.calls.filter(({ method }) => method === 'values.batchUpdate').flatMap(({ args }) => args.requestBody.data);
}

test('mixed A:Q and Q:AG records for the same employee are read by their own IDs and physical rows', async () => {
  const original = record('REQ-ORIGINAL', { totalDays: '2', notes: 'A note mentions REQ-NOT-AN-ID' });
  const shifted = record('REQ-SHIFTED', { totalDays: 2, notes: original.notes });
  const h = loadSheets({ leaveRows: [HEADER, cells(original), [], place([], 16, shifted),
    cells(record('REQ-OTHER', { slackUserId: 'UOTHER' }))] });
  const before = h.snapshot();
  const requests = copy(await h.api.getLeaveRequestsBySlackId(' UFICTEMP '));
  assert.equal(requests.length, 2);
  assert.deepEqual(requests.map(({ requestId, rowIndex, storageColumnOffset }) => ({ requestId, rowIndex, storageColumnOffset })), [
    { requestId: 'REQ-ORIGINAL', rowIndex: 2, storageColumnOffset: 0 },
    { requestId: 'REQ-SHIFTED', rowIndex: 4, storageColumnOffset: 16 },
  ]);
  const payload = ({ requestId, rowIndex, storageColumnOffset, ...rest }) => rest;
  assert.deepEqual(payload(requests[0]), payload(requests[1]));
  assert.equal(requests[0].totalDays, 2);
  for (const request of requests) assert.deepEqual(copy(await h.api.getLeaveRequestById(` ${request.requestId} `)), request);
  assert.equal(await h.api.getLeaveRequestById('REQ-MISSING'), null);
  assert.deepEqual(copy(await h.api.getLeaveRequestsBySlackId('UNREGISTERED')), []);
  assert.deepEqual(h.snapshot(), before);
  assert.equal(h.writes().length, 0);
  assert.ok(h.calls.every(({ method, args }) => method === 'values.get' && args.range === "'Leave Requests'"));
});

for (const leaveType of ['Annual', 'Maternity']) {
  test(`two distinct records on one physical row survive Q overlap; ${leaveType} derives its default day basis`, async () => {
    const first = record('REQ-FIRST', { leaveType, dayBasis: leaveType === 'Maternity' ? 'Calendar' : 'Working' });
    const second = record('REQ-SECOND', { dayBasis: 'Working' });
    const h = loadSheets({ leaveRows: [HEADER, sharedRow(first, second)] });
    const records = copy(await h.api.getLeaveRequestsBySlackId('UFICTEMP'));
    assert.equal(records.length, 2);
    assert.deepEqual(records.map((r) => [r.requestId, r.rowIndex, r.storageColumnOffset]), [['REQ-FIRST', 2, 0], ['REQ-SECOND', 2, 16]]);
    assert.equal(h.grids.get('Leave Requests')[1][16], second.submittedAt);
    assert.equal(records[0].dayBasis, leaveType === 'Maternity' ? 'Calendar' : 'Working');
    assert.equal(records[1].dayBasis, 'Working');
    assert.equal(h.writes().length, 0);
  });
}

test('empty values responses and header / off-layout REQ text do not invent leave records', async () => {
  const empty = loadSheets({ leaveRows: [] });
  assert.equal(await empty.api.getLeaveRequestById('REQ-MISSING'), null);
  assert.deepEqual(copy(await empty.api.getLeaveRequestsBySlackId('UFICTEMP')), []);
  const noise = new Array(49).fill('');
  noise[0] = 'REQ-IN-COLUMN-A'; noise[8] = 'REQ-IN-NOTES'; noise[42] = 'REQ-UNSUPPORTED-OFFSET';
  const h = loadSheets({ leaveRows: [HEADER, noise, cells(record('REQ-VALID'))] });
  assert.deepEqual(copy(await h.api.getLeaveRequestsBySlackId('UFICTEMP')).map((r) => r.requestId), ['REQ-VALID']);
  assert.equal(h.writes().length + empty.writes().length, 0);
});

for (const [label, offsets, sameRow] of [
  ['two original records', [0, 0], false], ['two shifted records', [16, 16], false],
  ['original then shifted', [0, 16], false], ['shifted then original', [16, 0], false],
  ['both layouts on one row', [0, 16], true],
]) {
  test(`duplicate ID anywhere blocks reads and every ID-based write before mutation: ${label}`, async () => {
    const duplicate = record('REQ-DUPLICATE');
    const duplicates = sameRow ? [sharedRow(duplicate, duplicate)]
      : [place([], offsets[0], duplicate), [], place([], offsets[1], { ...duplicate, requestId: ' REQ-DUPLICATE ' })];
    const h = loadSheets({ leaveRows: [HEADER, cells(record('REQ-UNIQUE')), ...duplicates] });
    const before = h.snapshot();
    const operations = [
      () => h.api.getLeaveRequestById('REQ-UNIQUE'),
      () => h.api.getLeaveRequestById('REQ-DUPLICATE'),
      () => h.api.getLeaveRequestsBySlackId('UNRELATED-EMPLOYEE'),
      () => h.api.updateLeaveRequestStatus('REQ-UNIQUE', 'Approved', 'Do not write'),
      () => h.api.updateLeaveRequestApprovalData('REQ-UNIQUE', { directManagerApproval: 'Do not write' }),
      () => h.api.updateLeaveRequestAttachments('REQ-UNIQUE', 'https://example.invalid/proof'),
      () => h.api.claimLeaveRequestDecision('REQ-UNIQUE', 'Approval Processing'),
    ];
    for (const operation of operations) await assert.rejects(operation(), { code: 'LEAVE_DUPLICATE_REQUEST_ID' });
    assert.equal(h.writes().length, 0);
    assert.deepEqual(h.snapshot(), before);
  });
}

for (const [label, changes, code] of [
  ['unknown leave type', { leaveType: 'Personal' }, 'LEAVE_RECORD_LAYOUT_INVALID'],
  ['missing employee', { slackUserId: '  ' }, 'LEAVE_RECORD_LAYOUT_INVALID'],
  ['missing request ID', { requestId: '' }, 'LEAVE_RECORD_ID_INVALID'],
  ['malformed request ID', { requestId: 'NOT-A-REQUEST-ID' }, 'LEAVE_RECORD_ID_INVALID'],
  ['prefix-only request ID', { requestId: 'REQ-' }, 'LEAVE_RECORD_ID_INVALID'],
  ['non-numeric days', { totalDays: 'not a number' }, 'LEAVE_RECORD_DAYS_INVALID'],
  ['negative days', { totalDays: -1 }, 'LEAVE_RECORD_DAYS_INVALID'],
  ['blank days', { totalDays: '' }, 'LEAVE_RECORD_DAYS_INVALID'],
  ['missing days', { totalDays: undefined }, 'LEAVE_RECORD_DAYS_INVALID'],
  ['non-finite days', { totalDays: Infinity }, 'LEAVE_RECORD_DAYS_INVALID'],
  ['impossible date', { startDate: '2026-02-30' }, 'LEAVE_RECORD_DATES_INVALID'],
  ['non-ISO date', { startDate: '15/11/2026' }, 'LEAVE_RECORD_DATES_INVALID'],
  ['reversed date span', { startDate: '2026-11-17' }, 'LEAVE_RECORD_DATES_INVALID'],
  ['missing end date', { endDate: '' }, 'LEAVE_RECORD_DATES_INVALID'],
  ['missing status', { status: '' }, 'LEAVE_RECORD_STATUS_INVALID'],
  ['whitespace status', { status: '  ' }, 'LEAVE_RECORD_STATUS_INVALID'],
]) {
  test(`an unrelated malformed shifted ID fails closed before a requested approval: ${label}`, async () => {
    const h = loadSheets({ leaveRows: [HEADER, cells(record('REQ-TARGET')), place([], 16, record('REQ-BAD', changes))] });
    const before = h.snapshot();
    await assert.rejects(h.api.updateLeaveRequestApprovalData('REQ-TARGET', { status: 'Approved' }), { code });
    await assert.rejects(h.api.claimLeaveRequestDecision('REQ-TARGET', 'Approval Processing'), { code });
    assert.equal(h.writes().length, 0);
    assert.deepEqual(h.snapshot(), before);
  });
}

for (const offset of [0, 16]) {
  const layout = offset === 0 ? 'original' : 'shifted';
  const columns = offset === 0 ? ['H', 'I', 'L', 'M', 'N'] : ['X', 'Y', 'AB', 'AC', 'AD'];
  test(`${layout} approval/status/history batch writes only the target record's exact cells`, async () => {
    const h = loadSheets({ leaveRows: pairFixture(offset) });
    const before = h.snapshot();
    await h.api.updateLeaveRequestApprovalData('REQ-TARGET', {
      status: 'Approved', managerNotes: '=literal manager note', directManagerApproval: 'Approved — Manager',
      departmentHeadApproval: 'Approved — Department', finalAcknowledgement: 'Acknowledged — Final',
      totalDays: 999, employeeName: 'Must not change', storageColumnOffset: 16 - offset,
      rowIndex: 99, deliveryDate: 'Must not change',
    });
    const data = batchData(h);
    assert.deepEqual(data.map((item) => item.range), columns.map((column) => `Leave Requests!${column}3`));
    assertOnlyCellsChanged(h, before, 'Leave Requests', 3, [
      [offset + 7, 'Approved'], [offset + 8, '=literal manager note'],
      [offset + 11, 'Approved — Manager'], [offset + 12, 'Approved — Department'],
      [offset + 13, 'Acknowledged — Final'],
    ]);
    const saved = await h.api.getLeaveRequestById('REQ-TARGET');
    assert.equal(saved.totalDays, 2); assert.equal(saved.managerNotes, '=literal manager note');
    assert.equal(h.writes().length, 1);
  });

  test(`${layout} status helper writes status and notes in place, with omitted notes cleared only at that cell`, async () => {
    const h = loadSheets({ leaveRows: pairFixture(offset) });
    let before = h.snapshot();
    await h.api.updateLeaveRequestStatus('REQ-TARGET', 'Rejected', '=literal rejection note');
    assertOnlyCellsChanged(h, before, 'Leave Requests', 3, [[offset + 7, 'Rejected'], [offset + 8, '=literal rejection note']]);
    before = h.snapshot();
    await h.api.updateLeaveRequestStatus('REQ-TARGET', 'Pending');
    assertOnlyCellsChanged(h, before, 'Leave Requests', 3, [[offset + 7, 'Pending'], [offset + 8, '']]);
    assert.deepEqual(batchData(h).map((item) => item.range), [columns[0], columns[1], columns[0], columns[1]].map((column) => `Leave Requests!${column}3`));
    assert.equal(h.writes().length, 2);
  });

  test(`${layout} proof upload writes J/Z and H/X only, leaving history and both records intact`, async () => {
    const h = loadSheets({ leaveRows: pairFixture(offset, { status: 'Pending Documents', attachmentUrls: 'PENDING_UPLOAD' }) });
    const before = h.snapshot();
    const proof = '=https://files.example.invalid/confidential-proof.pdf';
    await h.api.updateLeaveRequestAttachments('REQ-TARGET', proof);
    assert.deepEqual(batchData(h).map((item) => item.range), [`Leave Requests!${offset === 0 ? 'J' : 'Z'}3`, `Leave Requests!${columns[0]}3`]);
    assertOnlyCellsChanged(h, before, 'Leave Requests', 3, [[offset + 9, proof], [offset + 7, 'Pending']]);
    const saved = await h.api.getLeaveRequestById('REQ-TARGET');
    assert.equal(saved.attachmentUrls, proof); assert.equal(saved.status, 'Pending');
    assert.equal(h.writes().length, 1);
  });

  test(`${layout} CAS targets exactly ${columns[0]}, and two simultaneous stale readers produce exactly one winner`, { timeout: 3000 }, async () => {
    const h = loadSheets({ leaveRows: pairFixture(offset) });
    const before = h.snapshot();
    h.holdNextLeaveReads(2);
    const results = await Promise.all([
      h.api.claimLeaveRequestDecision('REQ-TARGET', 'Approval Processing'),
      h.api.claimLeaveRequestDecision('REQ-TARGET', 'Approval Processing'),
    ]);
    assert.equal(results.filter((result) => result.claimed).length, 1);
    assert.equal(results.filter((result) => !result.claimed).length, 1);
    assert.ok(results.every((result) => result.request.status === 'Approval Processing'));
    assert.deepEqual(h.casCounts, [1, 0]);
    const writes = h.writes();
    assert.equal(writes.length, 2);
    for (const { method, args } of writes) {
      assert.equal(method, 'spreadsheets.batchUpdate');
      assert.equal(args.requestBody.requests.length, 1);
      assert.deepEqual(args.requestBody.requests[0].findReplace, {
        find: 'Pending', replacement: 'Approval Processing', matchCase: true, matchEntireCell: true,
        searchByRegex: false, includeFormulas: false,
        range: { sheetId: LEAVE_SHEET_ID, startRowIndex: 2, endRowIndex: 3,
          startColumnIndex: offset + 7, endColumnIndex: offset + 8 },
      });
    }
    assertOnlyCellsChanged(h, before, 'Leave Requests', 3, [[offset + 7, 'Approval Processing']]);
    assert.equal(h.calls.filter(({ method }) => method === 'spreadsheets.get').length, 1);
    assert.equal((await h.api.claimLeaveRequestDecision('REQ-TARGET', 'Second Processing')).claimed, false);
    const missing = await h.api.claimLeaveRequestDecision('REQ-MISSING', 'Approval Processing');
    assert.equal(missing.claimed, false); assert.equal(missing.request, null);
    assert.equal(h.writes().length, 2, 'Mismatched/missing requests do not make another CAS write');
  });

  test(`${layout} CAS does not replace a status formula whose displayed value is Pending`, async () => {
    const h = loadSheets({ leaveRows: pairFixture(offset) });
    h.setFormula(3, offset + 7, '="Pending"', 'Pending');
    const before = h.snapshot();
    const formulasBefore = copy([...h.formulas]);
    const result = await h.api.claimLeaveRequestDecision('REQ-TARGET', 'Approval Processing');
    assert.equal(result.claimed, false); assert.equal(result.request.status, 'Pending');
    assert.deepEqual(h.casCounts, [0]);
    assert.deepEqual(h.snapshot(), before); assert.deepEqual([...h.formulas], formulasBefore);
    assert.equal(h.writes().length, 1);
  });

  test(`${layout} CAS honors a later stage's exact expected status`, async () => {
    const expected = 'Pending Department Head Approval';
    const h = loadSheets({ leaveRows: pairFixture(offset, { status: expected }) });
    assert.equal((await h.api.claimLeaveRequestDecision('REQ-TARGET', 'Wrong Processing')).claimed, false);
    assert.equal(h.writes().length, 0);
    const result = await h.api.claimLeaveRequestDecision('REQ-TARGET', 'Department Head Approval Processing', expected);
    assert.equal(result.claimed, true);
    assert.equal(h.writes()[0].args.requestBody.requests[0].findReplace.find, expected);
    assert.equal(h.grids.get('Leave Requests')[2][offset + 7], 'Department Head Approval Processing');
  });
}

test('maternity O/P/Q and shifted AE/AF/AG decode to the same delivery/return dates and calendar basis', async () => {
  const maternity = { leaveType: 'Maternity', startDate: '2026-11-12', endDate: '2027-02-11', totalDays: 92,
    status: 'Pending Documents', deliveryDate: '2026-11-12', returnDate: '2027-02-12', dayBasis: 'Calendar' };
  const h = loadSheets({ leaveRows: [HEADER, cells(record('REQ-MAT-ORIGINAL', maternity)),
    [], place([], 16, record('REQ-MAT-SHIFTED', maternity))] });
  const records = copy(await h.api.getLeaveRequestsBySlackId('UFICTEMP'));
  assert.equal(records.length, 2);
  for (const request of records) {
    assert.equal(request.deliveryDate, '2026-11-12'); assert.equal(request.returnDate, '2027-02-12');
    assert.equal(request.dayBasis, 'Calendar'); assert.equal(request.totalDays, 92);
    assert.equal(request.status, 'Pending Documents');
    assert.deepEqual(copy(await h.api.getLeaveRequestById(request.requestId)), request);
    const row = h.grids.get('Leave Requests')[request.rowIndex - 1];
    assert.deepEqual(row.slice(request.storageColumnOffset + 14, request.storageColumnOffset + 17), ['2026-11-12', '2027-02-12', 'Calendar']);
  }
  assert.equal(h.writes().length, 0);
});

test('CAS requires exactly one reported replacement, not a truthy or multi-cell count', async () => {
  const h = loadSheets({ leaveRows: [HEADER, cells(record('REQ-TARGET'))], casReplyCount: 2 });
  const result = await h.api.claimLeaveRequestDecision('REQ-TARGET', 'Approval Processing');
  assert.equal(result.claimed, false);
  assert.equal(result.request.status, 'Approval Processing');
  assert.equal(h.writes().length, 1);
  assert.deepEqual(h.casCounts, [1]);
});

test('concurrent appendCells calls allocate distinct A-rooted rows after all occupied columns without touching shifted records', async () => {
  const archival = new Array(33).fill(''); archival[32] = 'Far-right archival cell: preserve';
  const leaveRows = [HEADER, cells(record('REQ-EXISTING-A')), [],
    place([], 16, record('REQ-EXISTING-Q')), [], archival, [], []];
  const h = loadSheets({ leaveRows });
  const before = h.snapshot();
  const inputs = Array.from({ length: 12 }, (_, index) => record(`REQ-NEW-${index}`, {
    totalDays: index === 0 ? 0 : index + 0.5,
    employeeName: '=SUM(1,1)', notes: '=literal confidential note',
    attachmentUrls: '=https://example.invalid/proof', directManagerApproval: '=literal history',
    departmentHeadApproval: '=literal department', finalAcknowledgement: '=literal acknowledgement',
    deliveryDate: '=literal delivery date', returnDate: '=literal return date',
  }));
  await Promise.all(inputs.map((request) => h.api.addLeaveRequest(request)));
  const writes = h.writes();
  assert.equal(writes.length, inputs.length);
  assert.ok(writes.every(({ method }) => method === 'spreadsheets.batchUpdate'));
  assert.equal(h.calls.filter(({ method }) => method === 'spreadsheets.get').length, 1);
  assert.equal(h.calls.filter(({ method }) => method === 'values.get').length, 0, 'No read/allocate/write append race');
  const grid = h.grids.get('Leave Requests');
  assert.deepEqual(grid.slice(0, 6), before['Leave Requests'].slice(0, 6));
  assert.deepEqual(h.grids.get('Employee Balances'), before['Employee Balances']);
  assert.equal(grid.length, 6 + inputs.length);
  const appended = grid.slice(6);
  assert.equal(new Set(appended.map((row) => row[10])).size, inputs.length);
  assert.deepEqual(appended.map((row) => row[10]).sort(), inputs.map((request) => request.requestId).sort());
  for (const { args } of writes) {
    assert.equal(args.requestBody.requests.length, 1);
    const append = args.requestBody.requests[0].appendCells;
    assert.equal(append.sheetId, LEAVE_SHEET_ID); assert.equal(append.fields, 'userEnteredValue');
    const typed = append.rows[0].values;
    const input = inputs.find((request) => request.requestId === typed[10].userEnteredValue.stringValue);
    assert.ok(input); assert.equal(typed.length, 17);
    assert.deepEqual(typed[6], { userEnteredValue: { numberValue: input.totalDays } });
    for (let index = 0; index < typed.length; index += 1) {
      if (index === 6) continue;
      assert.equal(typeof typed[index].userEnteredValue.stringValue, 'string');
      assert.ok(!Object.hasOwn(typed[index].userEnteredValue, 'formulaValue'));
    }
    assert.equal(typed[1].userEnteredValue.stringValue, '=SUM(1,1)');
    assert.equal(typed[8].userEnteredValue.stringValue, input.notes);
    assert.equal(typed[9].userEnteredValue.stringValue, input.attachmentUrls);
    assert.equal(typed[16].userEnteredValue.stringValue, 'Working');
    assert.ok(Number.isFinite(Date.parse(typed[0].userEnteredValue.stringValue)));
  }
  const requests = copy(await h.api.getLeaveRequestsBySlackId('UFICTEMP'));
  assert.equal(requests.length, inputs.length + 2);
  for (const input of inputs) {
    const saved = await h.api.getLeaveRequestById(input.requestId);
    assert.equal(saved.storageColumnOffset, 0); assert.ok(saved.rowIndex >= 7);
    assert.equal(saved.totalDays, input.totalDays); assert.equal(saved.managerNotes, input.notes);
  }
  assert.equal((await h.api.getLeaveRequestById('REQ-EXISTING-Q')).storageColumnOffset, 16);
});

test('maternity appendCells stores dates and Calendar as strings while rejecting non-finite numeric cells before writing', async () => {
  const h = loadSheets();
  await h.api.addLeaveRequest(record('REQ-MATERNITY', { leaveType: 'Maternity', totalDays: 92,
    status: 'Pending Documents', deliveryDate: '2026-11-12', returnDate: '2027-02-12' }));
  const row = h.grids.get('Leave Requests')[1];
  assert.deepEqual(row.slice(14, 17), ['2026-11-12', '2027-02-12', 'Calendar']);
  assert.equal(row[6], 92); assert.equal(row[7], 'Pending Documents');
  const before = h.snapshot();
  for (const totalDays of [NaN, Infinity, -Infinity]) {
    await assert.rejects(h.api.addLeaveRequest(record('REQ-INVALID-NUMBER', { totalDays })), /Invalid numeric leave value/);
  }
  assert.deepEqual(h.snapshot(), before); assert.equal(h.writes().length, 1);
});

function loadHandler(api) {
  const module = { exports: {} };
  const realRequire = createRequire(HANDLER_FILE);
  vm.runInNewContext(fs.readFileSync(HANDLER_FILE, 'utf8'), {
    module, exports: module.exports,
    require: (id) => id === '../utils/sheets' ? api : realRequire(id),
    process: { env: { HR_CHANNEL_ID: 'CFICTHR', FINAL_ACKNOWLEDGER_SLACK_ID: '' } }, console,
  }, { filename: HANDLER_FILE });
  const handlers = {};
  const register = (id, handler) => { handlers[id] = handler; };
  module.exports.registerLeaveHandlers({ command: register, action: register, view: register, event: register });
  return handlers;
}

test('real handler approves a shifted single-manager annual request in X/AB, deducts balances once, notifies HR once, and removes old buttons', async () => {
  const h = loadSheets({ leaveRows: pairFixture(16) });
  const before = h.snapshot();
  const handlers = loadHandler(h.api);
  const events = [], errors = [];
  const client = { chat: {
    postMessage: async (payload) => { events.push(['message', copy(payload)]); return { ok: true, channel: payload.channel, ts: '1.2' }; },
    update: async (payload) => { events.push(['message_update', copy(payload)]); return { ok: true }; },
  } };
  const approve = () => handlers.approve_leave({
    ack: async () => { events.push(['ack']); },
    action: { value: JSON.stringify({ requestId: 'REQ-TARGET', stageKey: 'final_manager', expectedStatus: 'Pending' }) },
    body: { user: { id: 'UFICTMANAGER' }, channel: { id: 'DMANAGER' }, message: { ts: '1.2' } },
    client, logger: { error: (...args) => errors.push(args), info() {} },
  });
  await Promise.all([approve(), approve()]);
  await approve(); // A stale retry must not reapprove, rededuct, or renotify.
  assert.deepEqual(errors, []);
  const saved = await h.api.getLeaveRequestById('REQ-TARGET');
  assert.equal(saved.status, 'Approved'); assert.equal(saved.storageColumnOffset, 16);
  assert.match(saved.directManagerApproval, /^Approved — Manager: <@UFICTMANAGER> — /);
  const expected = copy(before);
  expected['Leave Requests'][2][23] = 'Approved';
  expected['Leave Requests'][2][27] = saved.directManagerApproval;
  expected['Employee Balances'][1][4] = 8;
  expected['Employee Balances'][1][5] = 13;
  assert.deepEqual(h.snapshot(), expected, 'Only X/AB and the two annual balance cells may change');
  const balanceBatches = h.calls.filter(({ method, args }) => method === 'values.batchUpdate'
    && args.requestBody.data.some(({ range }) => range.startsWith('Employee Balances!')));
  assert.equal(balanceBatches.length, 1);
  assert.deepEqual(balanceBatches[0].args.requestBody.data, [
    { range: 'Employee Balances!E2', values: [[8]] }, { range: 'Employee Balances!F2', values: [[13]] },
  ]);
  assert.deepEqual(batchData(h).filter(({ range }) => range.startsWith('Leave Requests!')).map(({ range }) => range),
    ['Leave Requests!AB3', 'Leave Requests!X3']);
  assert.deepEqual(h.casCounts, [1]);
  assert.equal(events.filter(([kind, payload]) => kind === 'message' && payload.channel === 'CFICTHR').length, 1);
  assert.equal(events.filter(([kind, payload]) => kind === 'message' && payload.channel === 'UFICTEMP').length, 1);
  assert.equal(events.filter(([kind]) => kind === 'ack').length, 3);
  const replacements = events.filter(([kind]) => kind === 'message_update').map(([, payload]) => payload);
  assert.ok(replacements.length >= 2);
  assert.ok(replacements.every((payload) => payload.channel === 'DMANAGER' && payload.ts === '1.2'));
  assert.ok(replacements.every((payload) => payload.blocks.every((block) => block.type !== 'actions')));
  assert.match(replacements.at(-1).text, /approved/i);
});
