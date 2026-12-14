# Fixing leave requests recorded in the wrong columns

> Historical release guide: use **CSV_VERIFIED_FIX_GUIDE.md**, **SLACK_HR_APP_CSV_VERIFIED_FIX.zip**, and release `leave-legacy-upload-compat-2026-12-14` for current deployment and recovery. The mixed-column correction below is retained, with a narrow compatibility exception for inert unfinished legacy upload records. Do not delete rows or move columns.

The screenshots show two layouts in the same **Leave Requests** tab. Older records start in A. Another group starts in Q. Do not move or delete whole columns: doing so could damage the older records.

This release reads both layouts, updates each request where it already exists, and writes new records from A. **It does not move records, reset approvals, resend historical messages, or change balances on deployment.**

The code correction is prepared locally. It must be uploaded to GitHub and deployed to Render before it affects your Slack app.

## What caused the lookup failure

The previous code looked for every Request ID in K and status in H. Your affected request's ID is in AA and its status is in X, so that code could not locate it to process the manager's action.

The saving method also allowed Google to select a logical table when appending a row. Asking it to append within A:Q did not guarantee that the row would start in A. This is a confirmed weakness in the saving method; the screenshots do not establish how each historical record originally reached Q.

## What changes in this release

| Field | Original records | Misplaced records |
| --- | --- | --- |
| Timestamp | A | Q |
| Employee name | B | R |
| Employee Slack ID | C | S |
| Leave type | D | T |
| Start / end dates | E / F | U / V |
| Days | G | W |
| Status | H | X |
| Notes | I | Y |
| Private proof links | J | Z |
| Request ID | K | AA |
| Direct-manager approval | L | AB |
| Department-head approval | M | AC |
| Final acknowledgement | N | AD |
| Maternity delivery / return dates | O / P | AE / AF |
| Day-count basis | Q | AG |

The app reads both locations and uses the request's actual row and columns for approval claims, status changes, proof uploads, approval history and cancellation records. It does not copy either group over the other. It handles Q's overlap without rewriting an entire old row.

For future records, it uses Google's sheet-level `appendCells` operation. That appends a complete row from A after the last row containing data, rather than choosing a logical table's starting column. It does not allocate a row number by reading and then guessing the next empty row.

Duplicate Request IDs or record-shaped rows with invalid IDs, dates, day counts or missing status stop automated processing for HR review. They are not silently hidden or automatically repaired. A genuine zero-day record is not converted into a positive balance deduction by this update.

The package keeps the earlier three-level handoff/button correction and final HR notifications for all leave types. One-manager employees still need only their direct manager. **Do not change them to 3-Level.** Employee Balances column mappings are unchanged.

## 1. Keep a backup

In the original spreadsheet, select **File → Make a copy**. Keep that copy as a backup. Do not point the app at the copy, rename tabs, move cells, or restore an older spreadsheet version.

While deploying, ask managers to pause decisions on affected leave requests. Avoid sorting, inserting or deleting rows while an approval is being processed. The sheet is not a transactional database.

## 2. Deploy the complete application

Use **SLACK_HR_APP_SHEET_LAYOUT_FIX.zip**. This is a full replacement application package with the other existing HR modules retained.

1. Download and extract the ZIP.
2. Open the existing repository: https://github.com/123admin345/hr-app
3. Select **Add file → Upload files**.
4. Upload the extracted contents into the repository root, replacing matching files. Do not upload the ZIP itself or create a new enclosing folder.
5. Check that `index.js`, `package.json`, `package-lock.json`, `src`, `assets` and `test` are at the root. The new `src/utils/leaveSheetLayout.js` is required along with the updated `src/utils/sheets.js`.
6. Commit with a message such as **Fix mixed-column leave records and anchor new rows to A**.
7. Open the existing **hr-app** service in Render.
8. Choose **Manual Deploy → Deploy latest commit**, unless that same commit is already deploying automatically.
9. Wait for successful completion.

No new Slack command, permission scope, environment variable or Sheet column is required. Keep existing Slack/Google credentials and HR-channel configuration unchanged. Do not recreate the app or service.

## 3. Check the deployed release

Open:

https://hr-app-lbqd.onrender.com/health

The JSON must include:

```json
"release": "leave-sheet-layout-2026-12-14"
```

The earlier `leave-stage-handoff-2026-12-14` marker identifies the previous release, not this storage correction.

A release marker confirms code identity. It does not confirm that a specific employee's approval or notification has succeeded.

## 4. Resume an existing request without resubmission

The affected example, **REQ-1797246992735-147**, is a one-manager Annual Leave request. In the screenshot it is Pending, with 11 days requested for 15–29 December 2026. Its current location is the Q-start layout.

After the new release is verified:

1. HR checks that the Request ID appears exactly once, not in both K and AA or in multiple rows.
2. HR checks the saved status, approval history and current balance. Confirm that this request has not already been counted or approved elsewhere.
3. Proceed only if it is genuinely **Pending** and its direct-manager approval field is empty. Confirm the manager is correctly assigned in Employee Balances. HR must also confirm no earlier balance deduction for this request. Then the assigned manager may use the **existing request message's Approve button once**. Do not submit new leave or reset its status.
4. For this one-manager request, successful completion should record Approved in **X**, direct-manager approval in **AB**, update the annual balance once, remove the old action buttons, and attempt the employee/#hr notifications independently.
5. If the status is already Approved, do not approve again. Review only any missing notifications.
6. If it is Processing, Needs HR Review, or has an inconsistent approval trail, pause and reconcile it before any decision.

For a genuine multi-level employee, the app continues the employee's configured route. An intermediate approval leaves the balance untouched; final completion happens only after all required stages. If a previous stage was saved but the next person never got a message, this package makes the row readable but does not automatically resend that historical handoff.

Some old messages may already have lost their buttons. Do not reset a status or create replacement leave to regain a button; an administrator must restore only the missing current-stage delivery after checking the saved record.

## 5. Check the next legitimate request

Do not create test leave against a real employee balance. On the next legitimate submission, verify that its new record starts in A, its Request ID is in K, and neither the original nor misplaced historical records were overwritten.

If an error appears, search Render logs for the Request ID and `[leave-decision]`. The layout checks use safe codes such as `LEAVE_DUPLICATE_REQUEST_ID`, `LEAVE_RECORD_ID_INVALID`, `LEAVE_RECORD_LAYOUT_INVALID`, `LEAVE_RECORD_DATES_INVALID`, `LEAVE_RECORD_DAYS_INVALID` and `LEAVE_RECORD_STATUS_INVALID`. Do not delete a row merely to suppress a check; HR must reconcile it.

The supported historical starts in this release are A and Q, matching the supplied screenshots. A request beginning elsewhere needs separate inspection. A failed or timed-out API call must not be blindly replayed: the write may have committed before its response was lost.

## Local checks

The complete application passed **311 automated tests**, with no failures or skipped tests. The new cases run the actual storage module against an in-memory Google API adapter. They check both record locations, overlapping rows, malformed/duplicate records, exact-cell updates and simultaneous approval claims. They also check concurrent new-row appends and strings beginning with `=`.

A real leave-handler test completes a misplaced one-manager Annual Leave request. It checks one balance update, one employee notification, one HR notification and removal of action buttons. Concurrent or stale clicks do not repeat those side effects in the test. Existing multi-level and all-leave notification regressions also pass.

These are local simulated checks, not live Slack or Google Sheets transactions. No employee data was changed to run them.

## Technical references

Google explains logical-table placement in its [values.append reference](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/append) and [write guide](https://developers.google.com/workspace/sheets/api/guides/values#append_values). The new write uses [AppendCellsRequest](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/request#appendcellsrequest). Batch operations are atomic within a request, but [separate requests and collaborator edits are not a general database transaction](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/batchUpdate).
