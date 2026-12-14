// Original leave records occupy A:Q. A later logical-table append could start
// at Q, putting those records in Q:AG. Never move cells or infer a global shift:
// both layouts may exist in the same sheet, including on the same physical row.
const LEAVE_STORAGE_OFFSETS = [0, 16];
const LEAVE_FIELD_OFFSETS = {
  status: 7,
  managerNotes: 8,
  attachmentUrls: 9,
  requestId: 10,
  directManagerApproval: 11,
  departmentHeadApproval: 12,
  finalAcknowledgement: 13,
};

function layoutError(code) {
  const error = new Error('The leave sheet contains an ambiguous or inconsistent request location. HR must check the existing record before any approval or balance change.');
  error.code = code;
  return error;
}

function columnLetter(zeroBasedIndex) {
  if (!Number.isInteger(zeroBasedIndex) || zeroBasedIndex < 0) throw new Error('Invalid sheet column.');
  let value = zeroBasedIndex + 1;
  let result = '';
  while (value > 0) {
    value -= 1;
    result = String.fromCharCode(65 + value % 26) + result;
    value = Math.floor(value / 26);
  }
  return result;
}

function leaveFieldRange(request, field) {
  const fieldOffset = LEAVE_FIELD_OFFSETS[field];
  if (fieldOffset === undefined || !LEAVE_STORAGE_OFFSETS.includes(request.storageColumnOffset)
    || !Number.isInteger(request.rowIndex) || request.rowIndex < 1) throw new Error('Invalid leave field location.');
  return `Leave Requests!${columnLetter(request.storageColumnOffset + fieldOffset)}${request.rowIndex}`;
}

function isStoredDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const milliseconds = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString().slice(0, 10) === value;
}

function isLegacyIncompleteUpload(row, offset) {
  const text = (field) => String(row[offset + field] ?? '').trim();
  const timestamp = text(0);
  const milliseconds = Date.parse(timestamp);
  // Old abandoned upload forms persisted exactly this inert shape. They do not
  // have a leave type or dates and must never become actionable leave requests.
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === timestamp
    && text(1) !== '' && /^[UW][A-Z0-9]+$/.test(text(2))
    && [3, 4, 5, 8, 11, 12, 13, 14, 15, 16].every((field) => row[offset + field] == null || row[offset + field] === '')
    && (row[offset + 6] === 0 || row[offset + 6] === '0')
    && row[offset + 7] === 'Pending' && row[offset + 9] === 'PENDING_UPLOAD';
}

function readLeaveRecords(rows = [], options = {}) {
  const records = [];
  const ids = new Set();
  const requestedId = String(options.requestId || '').trim();
  // A placeholder still occupies its ID. Check every supported ID location
  // before any placeholder exclusion or structural validation can return.
  rows.forEach((row) => {
    for (const offset of LEAVE_STORAGE_OFFSETS) {
      const id = String(row[offset + 10] || '').trim();
      if (!/^REQ-[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(id)) continue;
      if (ids.has(id)) throw layoutError('LEAVE_DUPLICATE_REQUEST_ID');
      ids.add(id);
    }
  });
  rows.forEach((row, index) => {
    for (const offset of LEAVE_STORAGE_OFFSETS) {
      const id = String(row[offset + 10] || '').trim();
      const type = String(row[offset + 3] || '').trim();
      const employeeId = String(row[offset + 2] || '').trim();
      const knownType = ['Annual', 'Sick', 'Hajj', 'Maternity'].includes(type);
      if (!/^REQ-[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(id)) {
        if (knownType && employeeId) throw layoutError('LEAVE_RECORD_ID_INVALID');
        continue;
      }
      if (isLegacyIncompleteUpload(row, offset)) {
        if (requestedId === id) throw layoutError('LEAVE_LEGACY_UPLOAD_INCOMPLETE');
        if (typeof options.onLegacyPlaceholder === 'function') {
          options.onLegacyPlaceholder({ rowIndex: index + 1, storageColumnOffset: offset });
        }
        continue;
      }
      if (!knownType || !employeeId) {
        throw layoutError('LEAVE_RECORD_LAYOUT_INVALID');
      }
      const basis = String(row[offset + 16] || '');
      const rawDays = row[offset + 6];
      const totalDays = Number(rawDays);
      if (rawDays === undefined || String(rawDays).trim() === '' || !Number.isFinite(totalDays) || totalDays < 0) throw layoutError('LEAVE_RECORD_DAYS_INVALID');
      if (!isStoredDate(row[offset + 4]) || !isStoredDate(row[offset + 5]) || row[offset + 4] > row[offset + 5]) {
        throw layoutError('LEAVE_RECORD_DATES_INVALID');
      }
      if (!String(row[offset + 7] || '').trim()) throw layoutError('LEAVE_RECORD_STATUS_INVALID');
      records.push({
        rowIndex: index + 1,
        storageColumnOffset: offset,
        status: row[offset + 7],
        managerNotes: row[offset + 8] || '',
        employeeName: row[offset + 1] || '',
        slackUserId: employeeId,
        leaveType: type,
        startDate: row[offset + 4] || '',
        endDate: row[offset + 5] || '',
        totalDays,
        attachmentUrls: row[offset + 9] || '',
        requestId: id,
        directManagerApproval: row[offset + 11] || '',
        departmentHeadApproval: row[offset + 12] || '',
        finalAcknowledgement: row[offset + 13] || '',
        deliveryDate: row[offset + 14] || '',
        returnDate: row[offset + 15] || '',
        // Q can also be the start of a shifted record. Do not treat its timestamp
        // as the original record's day-count basis if both share a physical row.
        dayBasis: ['Calendar', 'Working'].includes(basis) ? basis : type === 'Maternity' ? 'Calendar' : 'Working',
      });
    }
  });
  return records;
}

function leaveCellData(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Invalid numeric leave value.');
    return { userEnteredValue: { numberValue: value } };
  }
  // String values deliberately remain strings, even if they begin with '='.
  // This preserves RAW-style behavior for notes, IDs and confidential URLs.
  return { userEnteredValue: { stringValue: String(value ?? '') } };
}

module.exports = { LEAVE_STORAGE_OFFSETS, LEAVE_FIELD_OFFSETS, columnLetter, leaveFieldRange, readLeaveRecords, leaveCellData };
