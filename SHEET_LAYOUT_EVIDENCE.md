# Leave sheet layout evidence and API references

## Screenshots supplied on 14 December 2026

The user supplied a Leave Requests screenshot showing older records in columns A onward, including timestamps in A, names in B, employee Slack IDs in C, type in D, dates in E/F and days in G. The selected tab was Leave Requests. Rows 44–67 were visible. This confirms older correctly positioned records remain present.

A preceding screenshot showed another set of records starting in Q: timestamp Q, name R, employee Slack ID S, leave type T, dates U/V, days W, status X, notes Y, proof Z, request ID AA. The affected request REQ-1797246992735-147 appeared with Annual Leave, 15–29 December 2026, 11 days, status Pending. Only the visible area of the sheet was inspected; no live Google Sheet access or changes were made. The user said this employee has only one direct manager.

The original leave storage code read request IDs from K and status from H, and used values.append with range A:Q. This cannot locate a request whose ID is in AA. Screenshots do not establish whether humans moved cells or the append API originally placed those records there.

## Google Sheets append behavior

Official reference: https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/append

The input range locates a logical table; appended values begin at that table's first column. The range and RAW input option do not force column A. The response's tableRange/updates would identify the chosen destination, but no historical API responses were available for this incident.

Guide: https://developers.google.com/workspace/sheets/api/guides/values#append_values

The guide demonstrates a range that starts in A still appending to a later table starting in B. It also explains that majorDimension controls interpretation, not the chosen insertion location.

Alternative endpoint: https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/request#appendcellsrequest

A sheet-level AppendCellsRequest with sheetId and rows appends cells after the last row with data anywhere on that sheet, inserting rows if necessary. RowData values enumerate cells from the first column. fields:userEnteredValue limits changes to values in the new row. No tableId should be supplied. String values preserve notes/IDs/dates and do not interpret leading '=' as formulas; finite day counts use numberValue.

Batch semantics: https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/batchUpdate

A batch's requests apply atomically, but separate read/write operations are not a general database transaction. Collaborator sorting/insertion/deletion during an approval remains a risk with a row-index locator. Do not claim that mock concurrency tests prove unrestricted live isolation or that appendCells provides idempotency after a lost response.

## Recovery constraints

The two observed layouts overlap at Q: original day-count basis versus shifted timestamp. Do not cut/move whole columns or rewrite original A:Q rows. Use resolved per-record row index and column offset, and update only the specific status/history/proof fields. Refuse duplicate request IDs or malformed record-shaped rows before mutation. Do not reset statuses or recalculate historical balances automatically.
