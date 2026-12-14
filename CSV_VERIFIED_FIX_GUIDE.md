# CSV-verified leave correction and recovery

## What the CSV confirmed

Two unfinished upload records in **rows 9 and 10** have Request IDs but no leave type or leave dates. They were saved on 9 June 2026 with zero days, Pending status and a PENDING_UPLOAD marker.

The previous correction validated the whole tab and stopped on these records. That prevented it from reaching otherwise valid requests, including those starting in Q. This check was too broad for the historical records in your actual sheet.

The follow-up release recognizes only that exact unfinished-upload shape. It leaves those cells untouched and excludes them from actionable leave. Trying to approve or otherwise change either unfinished record by its own ID remains blocked. Other malformed records and duplicate IDs still stop processing for HR review.

**Do not delete rows 9 and 10, move columns, reset statuses or ask staff to resubmit.**

## The wider backlog

The export contains 83 complete records plus the two unfinished upload records. The complete records have these saved statuses:

| Status | Records | What to do |
| --- | ---: | --- |
| Pending | 34 | Review the existing request before one legitimate manager action |
| Pending Documents | 1 | Complete or reconcile the existing private proof step |
| Approved | 40 | Do not approve again; check any missing notification separately |
| Rejected | 2 | Preserve the saved decision |
| Cancelled | 6 | Preserve the cancellation; investigate only if its balance is inconsistent |

None of the complete nonfinal records has a saved direct-manager approval, department-head approval or final acknowledgement in this export. There are no saved intermediate-stage statuses. A manager may have clicked a button while the lookup was failing, without an approval being saved.

There are also groups with the same employee, leave type and dates under different Request IDs. Some groups contain both Pending and Approved records. These need HR reconciliation before any retry. Matching dates do not prove that a balance was deducted twice.

Use **Leave_Request_Recovery_Checklist.csv** as a private review list. It identifies every record by its export row and Request ID. It flags repeated date spans, past dates still pending, and zero working-day records. **Do not upload this checklist to GitHub or import it over the live Leave Requests tab.** It contains employee information and is not an app data file.

The CSV contains no Employee Balances data. It cannot establish prior deductions or identify each employee's configured route. HR must check the current balance and route before a pending request is decided.

## What the code retains

- It reads existing A–Q and Q–AG records and updates only each request's actual cells.
- Future requests start in A through sheet-level appendCells.
- Direct-manager, department-head and final-acknowledgement handoffs remain enabled.
- It removes decision buttons when Slack permits, with the existing replacement fallback.
- Final employee and #hr notifications are attempted independently for all leave types, without medical links in #hr.
- There are no new commands, Slack permissions, environment variables or Employee Balances columns.

Deployment does not automatically approve requests, alter balances, resend historical messages or restore buttons already removed from old messages.

## 1. Back up and deploy this follow-up release

1. In Google Sheets, choose **File → Make a copy**. Keep the copy as a backup; do not change the app's spreadsheet setting.
2. Ask managers to pause decisions during deployment. Do not sort, insert or delete rows while an approval is active.
3. Download and extract **SLACK_HR_APP_CSV_VERIFIED_FIX.zip**. Use this new package rather than the previous SHEET_LAYOUT_FIX ZIP.
4. Open https://github.com/123admin345/hr-app and select **Add file → Upload files**.
5. Upload the extracted application contents into the existing repository root. Replace matching files; do not upload the ZIP or create an extra enclosing folder.
6. Keep `index.js`, `package.json`, `package-lock.json`, `src`, `assets` and `test` at the root. The updated `src/utils/leaveSheetLayout.js` and `src/utils/sheets.js` are both required.
7. Commit with a message such as **Handle unfinished legacy upload records without blocking valid leave**.
8. In Render, open the existing **hr-app** service and choose **Manual Deploy → Deploy latest commit**, unless that commit is already deploying automatically.
9. Wait for successful completion. Keep existing credentials and settings unchanged.

The package retains the other HR modules, tests and PDF fonts. Do not recreate the Slack app or Render service. The uploaded employee CSV and private recovery checklist are not included in the application package.

## 2. Verify the new release

Open https://hr-app-lbqd.onrender.com/health

The response must include:

```json
"release": "leave-legacy-upload-compat-2026-12-14"
```

`leave-sheet-layout-2026-12-14` is the previous release that produced the reported validation error. A release marker confirms the code version, not successful completion of a real approval.

Render may log `[leave-sheet] Legacy incomplete upload excluded from actionable requests`, with code `LEAVE_LEGACY_UPLOAD_INCOMPLETE` and the row/column offset. This is a read-time exclusion, not deletion or approval. Logs do not include medical links or row contents.

## 3. Resume requests one at a time

Start with a genuine current request whose ID is unique and has no repeated-date warning. Do not mass-approve all Pending records.

For **REQ-1797246992735-147**, the export shows one record in **row 86**. It is Annual Leave for 15–29 December 2026, with 11 working days and Pending status. Its approval fields are empty. This is the single-manager example; do not change it to 3-Level.

After the new release is running:

1. Find the exact Request ID in the live sheet. Row numbers are from the export and may change if someone edits the sheet.
2. Confirm it still appears only once and remains Pending with empty approval fields.
3. HR confirms this request has not already been counted in the balance or replaced by another approved request.
4. Confirm the assigned manager and route in Employee Balances.
5. Only then may the assigned direct manager use the existing Slack request's **Approve button once**.
6. For the single-manager example, check Approved in **X**, direct-manager approval in **AB**, one balance update, removal of action buttons and final employee/#hr notifications.

If a message has no action buttons, do not reset the status or create replacement leave. Its current-stage delivery needs administrator review. If another error occurs, stop and capture its Request ID and error code; do not repeat the action blindly.

## 4. Three-layer requests

The same whole-tab error could block these requests too. The correction is not restricted to the single-manager example.

For an employee already configured as 3-Level, the route remains:

**Direct Manager approves → Department Head approves → Final Acknowledger acknowledges.**

Check the employee's existing **Employee Balances** row:

| Column | Meaning |
| --- | --- |
| C | Assigned direct manager's Slack ID |
| P | 3-Level |
| Q | Assigned department head's Slack ID |
| R | Assigned final acknowledger's Slack ID |

Do not change a one-manager employee to this route. Two-level acknowledgement employees remain **Direct Manager approval → Final acknowledgement**, with 2-Level in P and the final person in R.

For a three-layer request with no saved approval and no prior balance deduction, the existing direct-manager action can begin the route after deployment and HR checks. The department head should then receive the request with the first approval recorded. The final person receives an Acknowledge button after both approvals.

An intermediate approval does not deduct leave or send the final HR approval summary. The relevant balance and final notifications occur only at the final required step.

If a live request now shows Pending Department Head Approval or Pending Final Acknowledgement, continue only from that stage. Never repeat an earlier approval. If the assigned next person lacks a message, restore only the missing delivery after checking the record and their conversation. This release does not automatically resend historical handoffs.

## 5. Historical cleanup is a separate HR review

The two unfinished June records stay unchanged and cannot be acted on as leave. Their employee can use complete valid requests; the app does not attach new proof to these unfinished IDs.

The checklist's repeated-date and old-Pending flags are review prompts, not permission to delete or approve rows. Do not change historical balances based only on the CSV. Compare the employee's actual leave, saved decisions and current balance first.

Unknown corruption still stops processing. The exception covers only the audited inert upload shape, not arbitrary missing types, dates, IDs, proof or approval history. Separate Sheet reads/writes are not a general database transaction. A timeout may occur after a write commits, so do not blindly retry uncertain writes.
