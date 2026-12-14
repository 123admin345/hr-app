# Fixing three-level leave requests that stop after manager approval

> Historical guide: its handoff correction is retained in this package, but its deployment and release-check instructions are superseded by **SHEET_LAYOUT_FIX_GUIDE.md**. Use release `leave-sheet-layout-2026-12-14`, not the earlier marker below. Never move whole Leave Requests columns to follow an older fixed-column instruction.

The corrected package keeps the existing route: **Direct Manager approves → Department Head approves → Final Acknowledger acknowledges**. Each completed step should replace that person's action buttons with a status message. Leave balances and the final HR-channel summary are updated only after the last required step.

**Deployment status:** This is a prepared local correction, not a live deployment. On 14 December 2026, the live `/health` response did not contain a release marker. The public GitHub leave handler also lacked the earlier final-notification resilience update. This package includes that update as well as the three-level handoff correction.

## 1. Protect the requests already affected

Do not ask employees to submit the leave again. Do not reset a request to Pending or tell the direct manager to keep clicking Approve. Do not manually adjust balances to get a Slack message.

For one affected employee, open the original Google Sheet and take these screenshots:

| Tab | Cells to include | What they show |
| --- | --- | --- |
| Leave Requests | H and K:N | Status, Request ID, Direct Manager Approval, Department Head Approval, Final Acknowledgement |
| Employee Balances | C and P:R | Direct-manager Slack ID, leave route, department-head Slack ID, final-acknowledger Slack ID |

You may hide employee names, other employees' rows, notes and document links. Do not send Slack tokens, service-account credentials or medical proof.

Tell the administrator whether the manager sees an error after clicking Approve or whether nothing visible happens.

## 2. Check the route for a three-level employee

Use the employee's existing row in **Employee Balances**:

| Column | Required value |
| --- | --- |
| C | Direct manager's Slack Member ID |
| P | `3-Level` |
| Q | Department head's Slack Member ID |
| R | Final acknowledger's Slack Member ID |

Use actual Member IDs, not names, email addresses, profile links or typed mentions. Copy the Member ID from each person's Slack profile. The update trims surrounding spaces, but it cannot correct a wrong or inactive account.

For a two-level acknowledgement route, column P remains `2-Level`, C identifies the approving manager and R identifies the final acknowledger. Do not change other employees' routes.

The new code stops an unrecognized nonempty route instead of treating it as a one-manager route. Use the exact values above. If an existing request is already in progress, have HR inspect its saved approval history before changing its route or assigned people.

**No new Sheet columns are needed.** Keep occupied column S and the maternity fields in T/U unchanged. Keep Leave Requests columns O:Q unchanged.

## 3. What the code correction changes

The previous code saved the manager's approval and then tried to send the request to the next person. A failed Slack post stopped the remaining messages. If Slack also failed to edit the original message, the old buttons remained. This failure path was reproduced offline; the affected live request still needs its row and logs checked.

The correction:

- Saves the approval once and preserves the next pending stage if Slack delivery fails.
- Attempts the next-level message and reconciles the original manager message even when an employee DM fails.
- Uses Slack's original-message response mechanism as a fallback if `chat.update` cannot replace the buttons.
- Gives the manager a private warning with the Request ID and safe error code when delivery cannot be confirmed, where Slack permits the warning to be delivered.
- Binds new action buttons and rejection forms to their original stage. An old direct-manager message cannot decide the department-head stage, even if one person occupies both roles.
- Removes stale buttons when the app receives a later interaction, where Slack permits the edit. It does not resend a request merely because an old button was clicked.
- Checks required earlier approval records before allowing a later stage to proceed.
- Sends Slack's HTTP acknowledgement immediately instead of holding it while Sheets and other Slack calls finish. This is appropriate for the existing long-running Render service.
- Splits long notes and history into Slack-sized text sections.

The package retains the earlier correction that attempts final employee and HR notifications independently. It keeps medical proof out of the HR-channel summary and does not restore leave posts in #general or #social.

## 4. Upload the complete replacement package

Use **SLACK_HR_APP_THREE_LEVEL_HANDOFF_FIX.zip**. It is the full application, not just a patch.

1. Download and extract the ZIP on your computer.
2. Open your existing repository: https://github.com/123admin345/hr-app
3. Select **Add file → Upload files**.
4. Upload the extracted contents into the existing repository root. Do not upload the ZIP itself or create an extra enclosing folder.
5. Check that `index.js`, `package.json`, `package-lock.json`, `src`, `assets` and `test` remain at the root. The handler needs the new `src/utils/leaveHandoff.js` as well as `leaveNotifications.js`.
6. Commit the upload with a message such as **Fix multi-level leave handoff and stale buttons**.
7. Open the existing **hr-app** service in Render.
8. Select **Manual Deploy → Deploy latest commit**, unless Render has already started deploying that same commit automatically.
9. Wait for the deployment to complete successfully.

Keep the existing Render environment variables. Do not recreate the Render service or Slack app. There are no new Slack commands or requested permission scopes for this update.

For final HR summaries, keep `HR_CHANNEL_ID` set to the real #hr Channel ID and make sure the HR app has access to that channel. Do not make a private HR channel public.

## 5. Verify the deployed version

Open:

https://hr-app-lbqd.onrender.com/health

The response must include:

```json
"release": "leave-stage-handoff-2026-12-14"
```

If that exact release is absent, the correction has not been verified as running. A successful deployment or health response does not establish that Slack can reach the next assigned person.

In Render's **Logs**, look for the affected Request ID and these labels:

| Log label | Meaning |
| --- | --- |
| `[leave-handoff] Delivered` | Slack accepted the next-stage request |
| `[leave-handoff] Delivery failed` | The next-stage post failed or could not be confirmed; inspect destination, stage and code |
| `[leave-handoff] Employee update failed` | The employee's information message failed; the next-stage attempt is separate |
| `[leave-message] Update failed` | The normal source-message edit failed; the fallback may still succeed |
| `[leave-message] Replacement failed` | The fallback replacement also failed |
| `[leave-decision] Approval failed` | The action could not finish; inspect the saved row before doing anything else |
| `[leave-notification] Delivery failed` | A final employee or HR notification failed |

Common Slack error codes include `channel_not_found`, `user_not_found`, `account_inactive`, `missing_scope`, `cant_update_message`, `message_not_found` and `invalid_blocks`. Use the actual returned code to investigate; do not guess or replace tokens without an administrator's review. The updated handoff logs contain request/stage/destination/error codes, not medical links or raw Slack responses.

## 6. Handle the requests already stuck

Deploying this package does **not** automatically resend historical messages, change historical approvals, or repair balances.

| Saved status | Safe next step |
| --- | --- |
| Pending | Check whether a direct-manager approval is actually recorded. If the status and history disagree, HR must reconcile them. |
| Pending Department Head Approval | Confirm the direct-manager approval in L, the recipient in Employee Balances Q, and whether that person has the current request message. Restore only the missing delivery after administrator review; do not replay the direct-manager approval. |
| Pending Final Acknowledgement | Confirm every required earlier approval and the recipient in Employee Balances R. The remaining action is acknowledgement, not another direct-manager approval. |
| Approved | Reconcile the approval trail and confirm the balance was counted once. Repair only missing notifications. |
| A status ending in Processing, or containing Needs HR Review | HR must reconcile the saved status, history and balance before any retry or manual correction. |

For a missing next-stage message, the administrator needs the screenshots and error code to choose a notification-only recovery for that existing record. This package does not introduce an automatic recovery queue or an HR resend command. Slack timeouts can leave delivery uncertain, so first check the recipient's conversation to avoid duplicate request messages.

The app cannot promise removal of old buttons if Slack rejects both replacement methods. In that case the saved status and stage checks still prevent the old action from replaying a completed approval. Do not instruct users to click the old buttons as a recovery method.

## 7. Check the next legitimate three-level request

Do not create fake leave against a real employee balance. Use the next legitimate request, or an isolated test workspace and Sheet.

1. Direct manager approves. Their message loses Approve/Reject and shows the next stage. The department head receives a new request with the direct manager's recorded approval.
2. Department head approves. Their message loses Approve/Reject. The final person receives an **Acknowledge** button and both earlier approvals.
3. Final person acknowledges. Their action button is removed. The record becomes Approved, the relevant balance is updated once, and final employee/#hr messages are attempted independently.

For Annual Leave, the annual balance is deducted only at the final step. Sick, Hajj and Maternity retain their separate recording rules. No medical proof or proof links belong in #hr.

## Technical reference

Slack documents the `respond()` original-message mechanism in its [Bolt actions guide](https://docs.slack.dev/tools/bolt-js/concepts/actions). Its [interaction guide](https://docs.slack.dev/interactivity/handling-user-interaction) explains the three-second acknowledgement and the `response_url` replacement behavior. The installed Bolt receiver implementation was also checked when correcting acknowledgement timing.

## Validation supplied with this release

The working application passed 269 Node tests with no failures. They include offline Slack/Sheets fault cases, all four leave types through the three-level route, duplicate/stale actions, legacy-message compatibility, missing-history guards and a check using the installed Bolt HTTP acknowledgement class. These are local tests, not live Slack delivery results. No real employee leave or balances were created or changed during testing.
