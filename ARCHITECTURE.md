# Slack HR App Architecture

## Overview
A custom Slack app built with Node.js and the `@slack/bolt` framework. It uses Google Sheets as the database to store employee balances, leave requests, and public holidays.

## Tech Stack
- **Framework:** Node.js with `@slack/bolt`
- **Database:** Google Sheets API (`googleapis`)
- **Scheduling:** `node-cron` for automated reminders and announcements
- **Hosting:** Designed to be deployed on a free cloud platform (e.g., Render, Railway)

## Data Models (Google Sheets)
1. **Employee Balances:**
   - Employee Name
   - Slack User ID
   - Manager Slack ID
   - Annual Balance (Total)
   - Annual Used
   - Annual Remaining
   - Sick Days Used
   - Rollover Allowed (YES/NO)

2. **Leave Requests:**
   - Timestamp
   - Employee Name
   - Slack User ID
   - Leave Type (Annual, Sick, Hajj)
   - Start Date
   - End Date
   - Total Days
   - Status (Pending, Approved, Rejected, Cancelled)
   - Manager Notes
   - Attachment URLs (for Sick/Hajj)
   - Request ID
   - Direct Manager Approval
   - Department Head Approval
   - Final Acknowledgement

3. **Public Holidays:**
   - Holiday Name
   - Date

4. **New Hire Requests:**
   - One confidential request per vacancy or proposed hire.
   - Requester, company, department, job title, request and employment types, target start date, business case, replacement employee, salary range, and job requirements.
   - Captured Business Approver Slack ID, approval status, three approval records, rejection reason, and audit timestamp.

5. **Company Approvers:**
   - Company name, active Business Approver Slack ID, and active status.
   - The app copies the approver into each new-hire request when it is submitted, so a later configuration change cannot change who was authorised for an older request.

6. **Exit Re-Entry Visa Requests:**
   - Request ID
   - Submitted At
   - Employee Name and Slack User ID
   - Purpose (Work or Personal)
   - Payment Responsibility (Company paid or Employee paid)
   - Visa Type (Single or Multiple)
   - Requested Duration
   - Planned Departure and Return Dates
   - Status and HR issuance details

## Workflow Logic
1. **Request Leave (`/leave` command):**
   - Opens a Slack modal.
   - User selects Leave Type, Start Date, End Date, Manager.
   - If Sick or Hajj, prompts for file upload (Slack file share).
   - Submits request.
   - App sends a direct message to the selected Manager with Approve/Reject buttons.

2. **Leave Approval:**
   - Standard employees follow the existing single-manager approval route.
   - Employees marked `2-Level` in Employee Balances column P follow: Direct Manager approval → Final acknowledgement.
   - Employees marked `3-Level` in Employee Balances column P follow: Direct Manager approval → Department Head approval → Final acknowledgement.
   - The Department Head Slack ID is stored per affected employee in column Q. The final acknowledgement recipient’s Slack ID is stored per affected employee in column R, allowing the actual appropriate person to be selected without assigning an artificial job title.
   - Each next person receives a private Slack message showing earlier approvals. An intermediate approval does not deduct leave, notify HR, or notify the employee that leave is confirmed.
   - The final recipient sees one `Acknowledge` button only, with no Approve or Reject button. Their acknowledgement records that the completed approval route has been seen, then confirms the leave, deducts the balance, notifies the employee, and posts the summary to HR.
   - The Direct Manager or Department Head may reject while their approval is required. A final acknowledgement cannot reject the request.

3. **Employee Cancellation (`/cancel-leave` command):**
   - Employee can cancel their own approved leave only before its start date.
   - App restores the related annual, sick, or Hajj balance automatically.
   - App marks the leave request as Cancelled in Google Sheets.
   - App notifies the employee, their manager, and HR privately. No `#general` or `#social` announcement is sent.

4. **Automated Jobs:**
   - **Contract and Performance Reviews:** Opens contract reviews approximately 75 days before contract end dates, runs semi-annual review checks, and processes review deadlines.
   - **Public Holidays:** Runs weekly. Checks upcoming holidays and posts to `#general`.
   - **HR Reports:** Sends monthly leave and performance-review reports privately to HR.

5. **New Hire Request (`/request-new-hire` command):**
   - Managers and specifically configured requesters can submit a confidential request to open a vacancy or hire a proposed person.
   - The request is not an employment offer. It only requests permission to begin recruitment.
   - HR reviews first, Finance reviews second, then the Business Approver selected for the requested company makes the final decision.
   - The Business Approver is not assumed from an owner or job title. The person comes from the Company Approvers tab and is copied into the request record at submission.
   - Each completed decision replaces the old Slack buttons. The next reviewer receives a new private request message.
   - Final approval changes the status to `Approved — Recruitment May Begin`. HR can then begin recruitment, but must later complete a separate candidate-offer approval process.

6. **Exit Re-Entry Visa (`/request-exit-reentry-visa` command):**
   - Foreign employees marked as eligible in column O can submit exit re-entry visa requests in Slack.
   - Work-related requests are marked company paid. Personal requests are marked employee paid.
   - Requests go directly to HR. HR records whether the visa was issued, needs more information, or cannot be issued.
   - Employee receives the final result privately in Slack after HR completes the official issuance process.

7. **Saudi HTC Annual Performance Review & Growth Plan (`/start-performance-review` command):**
   - Manager or HR selects the Saudi HTC Annual Performance Review type and records the review period.
   - Managers can start a review only for their direct reports. The HR Manager, owner, configured admins, and users in `PERFORMANCE_HR_STARTER_IDS` or existing `VISA_HR_APPROVER_IDS` can start and administer a review for any registered employee.
   - The Slack forms reproduce the CEO-approved review: Results, Values, Project-Based Performance, 360-Degree Feedback Summary, Employee Self-Reflection, Overall Performance Assessment, Growth & Development Plan, Core Message, and Signatures.
   - **First annual review:** because no earlier KPI/OKR plan is recorded, the employee privately completes the three past Objective/Key Result/Target/Actual/Score entries, all five Saudi HTC 5Bs self-ratings using the visible approved 1–5 scale and value descriptions, and Part 5 Employee Self-Reflection. The manager privately completes 5Bs Manager Ratings and Observations; after the discussion window, the manager adds Part 1 Manager Commentary on the employee-entered objectives.
   - **Later annual review:** the manager privately records the three objectives agreed in the employee’s completed prior Growth & Development Plan, Manager Commentary on Results, and 5Bs Manager Ratings/Observations. The employee completes the 5Bs self-ratings and Part 5 Employee Self-Reflection.
   - Part 4 360-Degree Feedback Summary is manager-only and remains in the final manager form.
   - After the existing documented discussion and edit window, the manager completes the remaining approved sections, selects the final performance rating, and types the Manager Signature. The app does not invent an automatic rating, a self-overall score, or a project-score reweighting rule.
   - The employee then types the Employee Signature and may add Employee Comments (Optional). Google Sheets keeps the confidential final HR record.

## File Structure
- `index.js`: Main entry point, initializes Bolt app and cron jobs.
- `src/handlers/`: Contains command, action, and view submission handlers.
- `src/modals/`: Contains Block Kit JSON for modals.
- `src/utils/`: Google Sheets integration and Slack API helpers.
- `src/schedulers/`: Cron job definitions.

## Mixed-column leave storage correction

Release `leave-sheet-layout-2026-12-14` supports historical Leave Requests records starting in A (A:Q) and Q (Q:AG). Both starts can coexist, including distinct records on the same physical row. `leaveSheetLayout.js` decodes each request with its row index and storage column offset. Status, notes, proof and approval-history writes target only that request's actual cells. The status claim uses an exact single-cell find/replace in H or X. Existing cells are not moved or rewritten wholesale; Q's overlap is handled when interpreting the day-count basis.

The decoder rejects duplicate IDs and malformed record-shaped rows before mutations. Release `leave-legacy-upload-compat-2026-12-14` adds one narrow exception verified against the supplied export: inert legacy upload placeholders with valid IDs/employee details/timestamps, no leave type/dates/history/notes/maternity metadata, explicit zero days, exact Pending status and PENDING_UPLOAD marker. Only these logical candidates are omitted from actionable reads; their cells and physical row coordinates remain untouched. Direct ID lookups and every ID-based mutation helper reject them with `LEAVE_LEGACY_UPLOAD_INCOMPLETE`. Duplicate detection includes their IDs before exclusions. Location-only diagnostics are emitted once per location per process. This exclusion allows their employee to use complete valid requests; it does not resolve the abandoned upload.

All other detected corruption can still block the whole tab until HR review. Supported starts are A and Q, not arbitrary column displacement. New records use sheet-level `appendCells` with typed values beginning at A, avoiding logical-table detection and client-side row allocation. Strings beginning with `=` remain strings rather than formulas.

No historical approval, balance or notification replay occurs on deployment. Separate reads/writes are not a general transaction; do not sort, insert or delete rows while decisions are active. A lost API response does not justify blindly retrying a write. See `CSV_VERIFIED_FIX_GUIDE.md` for deployment and existing-request recovery. Employee exports and private recovery checklists must not be committed with the application.

## Annual review print export

`/download-annual-review` is restricted to users authorised for HR performance administration. It reads an existing manager-signed Saudi HTC annual case in `Completed` or `Awaiting Employee Signature` state. HR chooses the case in a Slack modal, or supplies its exact `PERF-...` Case ID as command text. The command does not update any Sheet cell or change review/signature status.

The Node PDFKit renderer reconstructs all approved Parts 1–9, including the initial employee self-reflections and both 5B ratings, from structured employee and manager scores. Missing fields are explicitly not recorded; weighted scores not captured by the app are not invented. The PDF uses bundled fonts under `assets/fonts`, paginates long answers, and provides blank handwritten signatures/dates separately from typed electronic signatures already in the record. Job title/department are read from the current employee profile, not an immutable historical snapshot.

The file is generated in memory and delivered with the supported Slack `filesUploadV2` method only to a `conversations.open` one-to-one DM for the authorised HR requester. No public HTTP route or public storage link is created. Required existing scopes are `chat:write`, `commands` and `im:write`; file generation adds `files:write`. Slack retention and workspace administrative access policies still apply. No automatic scanned-hard-copy filing or paper-signature-to-electronic-status reconciliation is implemented.

## Maternity leave extension

`/request-leave` now includes Maternity. Selecting it updates the modal to an actual delivery-date picker; the inclusive start is delivery day, the calendar return date is the third-month anniversary (clamped to month end), and the last leave day is the preceding day. This is the configured company rule, not a legal entitlement calculation. Calendar days include weekends and holidays.

A maternity request is persisted as Pending Documents and a PDF/image proving the actual delivery date must be uploaded in the employee's private HR System DM. The app checks that a file/link exists; the assigned reviewer must verify its contents/date. A Sheets single-cell status claim protects document processing. Pending Documents can be recovered after Render restarts; interrupted Document Processing requires HR review. Another documented leave request cannot overwrite a pending upload, and the same employee/delivery date cannot be knowingly submitted again while a request remains recorded.

Maternity follows the existing configured approval/acknowledgement route. Only the completed final step records the approved calendar-day span in Employee Balances column T, Maternity Leave Recorded (Calendar Days), using maternityUsed. Column S already contains an existing field in the user's sheet and is not modified. Annual, sick and Hajj counters are unchanged. This counter is cumulative recorded days, not an entitlement, remaining balance, annual reset or elapsed-days measure. Approval claims and button removal continue to protect a request against repeat processing.

Leave Requests retains A:N and appends O Delivery Date, P Calendar Return Date, Q Day Count Basis. Maternity rows use Calendar, while legacy leave types use Working. All request notes are written as RAW cell text to avoid formula interpretation. Approval summaries sent to HR do not contain proof links; no public maternity/leave announcement is sent to general or social. Slack file and HR Sheet access/retention remain governed by existing permissions.

Employee self-cancellation remains available only before a leave starts. Because maternity uses an actual delivery date, it normally starts today or earlier and cannot be self-cancelled; date corrections, extensions and reversals must go through HR. The restore helper supports maternity separately for controlled future-record corrections without altering annual counters, but there is no new HR correction command.

Saudi statutory pre-delivery leave, extensions, special medical circumstances and payroll calculation are not implemented by this fixed post-delivery form. See docs-maternity-policy-scope.md and confirm the applicable policy with HR/legal before launch.

### Maternity eligibility

Employee Balances column U is `Maternity Eligible (YES/NO)`. Only an explicitly trimmed case-insensitive YES becomes the employee.maternityEligible boolean. NO, missing, blank and unrecognised values do not enable maternity. HR maintains this flag in its restricted Sheet; employee names, presumed gender, manager status and admin roles never determine or override eligibility. The app's leave balance update helpers cannot write the eligibility flag.

The normal request modal contains only Annual, Sick and Hajj by default. An authenticated employee marked eligible receives the additional Maternity option; the normal form's contextual instructions also omit maternity when not eligible. Direct maternity-prefill builders downgrade to the standard form without explicit eligible options. An immediate Close-only loading view consumes the Slack trigger before loading the employee from Sheets; the form is then populated with views.update. The same entry point is used from the leave reminder.

Maternity eligibility is checked against the current employee record at selecting/reviewing/submitting a maternity request, before processing its private proof, before each approval/acknowledgement and before its separate counter is updated. Old form metadata is not trusted for eligibility. If HR removes eligibility while a request is pending, no new approval, acknowledgement or balance write is performed; HR must reconcile the existing request and correct the flag if appropriate. Existing recorded counters and completed leave records are not deleted merely because eligibility is NO. The eligibility flag is not an additional leave balance or an annual allocation and must not be self-selected by employees.
