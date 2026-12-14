# Fixing missing sick-leave notifications in #hr

**Historical guide — superseded.** For the current package, use `THREE_LEVEL_HANDOFF_FIX_GUIDE.md`. Its current release marker is `leave-stage-handoff-2026-12-14`, not the older marker below. The notification corrections described here are retained.

This update covers Annual, Sick, Hajj and Maternity Leave. It preserves the current approval routes, balances, private document uploads and other HR modules.

## What was found

The leave handler currently on the public GitHub repository matches the previously supplied version. It already includes sick-leave notifications, but it has two failure cases: an unsuccessful employee approval message prevents the HR-channel message from being attempted, and a notification error can change an already-approved request to “Needs HR Review” even though its balance has been updated. An empty HR_CHANNEL_ID also silently skips HR notifications.

These are confirmed code defects, not a confirmed explanation of a particular missing live message. The affected request's status and Render logs are needed to establish that.

## What this update changes

The employee and HR-channel notifications are attempted independently after the approval and balance update are saved. A failed message no longer changes the approved request into a failed approval. The final approver or acknowledger receives a private warning if a final notification fails, where Slack permits that warning to be delivered.

Render logs identify successful and failed notification attempts by request ID and destination. Failure logs include the Slack error code, not medical documents or proof links. The HR message clearly says “Sick Leave Approved” or the relevant leave type and includes the request ID. Missing HR_CHANNEL_ID now generates a warning instead of being silently ignored.

Notifications are still sent only after every required approval and final acknowledgement is complete. This does not add submission alerts, bypass approvals or change leave policy. There is no new Slack command, permission scope or Sheet column.

## Step 1 — Protect the affected existing request

Do not submit the same leave again, reset its status to Pending, manually increase its used balance, or approve it again to try to get a notification. Its days may already have been counted.

Open your original Google Sheet and select **Leave Requests**. Find the affected sick-leave request and record its request ID and status. A screenshot can hide employee names, notes and document links.

- **Pending Documents:** the request is waiting for the private supporting-document step. It has not reached final approval.
- **Pending:** the first required approval is still outstanding.
- **Pending Department Head** or **Pending Final Acknowledgement:** the route is not complete. Confirm that the assigned person received the next-stage message.
- **Approved:** the leave was recorded as complete; investigate notification delivery rather than submitting it again.
- **Approval Needs HR Review**, **Acknowledgement Needs HR Review**, or a status ending in **Processing:** HR must reconcile the recorded status, approval history and balance before any further action. Do not reset these automatically.

If an intermediate approver never received a message, this update does not automatically resend that handoff. The existing record needs administrator review.

## Step 2 — Confirm that the app is in #hr

Open **#hr** in Slack and click the channel name at the top. Check its integrations/apps and make sure the HR System app is added. If it is not there, use the channel's **Add apps** option and select your existing HR app. Slack's menus may vary slightly.

Private-channel membership is important: Slack requires the posting app to have access to the private channel. Do not make #hr public to solve this.

## Step 3 — Check the HR channel ID in Render

1. In Slack, open #hr's channel details and copy its **Channel ID**. It is an ID, not the text “#hr” and not the entire channel URL.
2. Open Render, then your existing **hr-app** web service.
3. Open **Environment** and find **HR_CHANNEL_ID**.
4. Set it to the actual #hr channel ID, without quotes or surrounding spaces. Do not change unrelated settings or share Slack tokens or Google credentials.
5. Save the change. If Render offers a save-and-deploy option, use it.

If Annual Leave notifications already arrive in the same channel, the destination and membership probably work; the specific sick request's status and error log become the more useful checks.

## Step 4 — Upload the corrected application

Use **SLACK_HR_APP_ALL_LEAVE_HR_NOTIFICATIONS_FIX.zip**, the complete application package supplied with this guide.

1. Extract the ZIP on your computer.
2. Open the existing repository: https://github.com/123admin345/hr-app
3. Select **Add file → Upload files**.
4. Upload the extracted contents into the repository root, not the ZIP itself and not a new outer folder. Keep `src` as `src`; do not create `src/src`.
5. Confirm that `index.js`, `package.json`, `src`, `assets` and `test` are at the same root level as before. Upload the complete `src` folder: the fix needs both the updated handler and the new helper.
6. Commit with a message such as “Fix final HR notifications for all leave types”.
7. In Render, open your existing service and select **Manual Deploy → Deploy latest commit**, unless its automatic deployment has already deployed that same commit.
8. Wait for the deployment to finish successfully.

The substantive application changes are `index.js`, `src/handlers/leaveHandler.js` and the new `src/utils/leaveNotifications.js`. The package also adds notification regression tests and this guide. It retains the earlier modules and PDF fonts. Do not delete the service, recreate the Slack app or change the Google Sheet structure.

## Step 5 — Confirm the corrected release is running

Open https://hr-app-lbqd.onrender.com/health

The response should include:

```json
"release": "leave-hr-notifications-2026-12-03"
```

Render's startup logs should show the same release and either a configured HR destination or **HR_CHANNEL_ID_MISSING**. A successful health response confirms the code version, not channel permissions or actual delivery.

## Step 6 — Check delivery without duplicating real leave

Use the next legitimate leave request and complete its existing approval route. Do not create a fake request against a real employee's balance merely to test a message. An administrator can instead use an isolated test workspace and Sheet.

After final completion, search #hr for the request ID or “Sick Leave”. In Render logs, search for **[leave-notification]** and the same request ID.

- **Delivered** with `recipient: 'hr'` means Slack accepted that HR-channel message. Compare the logged destination with #hr's actual channel ID if it is not visible where expected.
- **not_in_channel** indicates a channel-membership issue; add the HR app to the correct channel.
- **channel_not_found** requires checking the destination ID and the app's access, especially for private channels.
- **missing_scope** requires an app administrator to check the reported permission and existing Slack app installation; do not blindly replace tokens.
- **HR_CHANNEL_ID_MISSING** means the Render environment value needs to be set.
- If only an employee message failed, the HR message is still attempted independently.

If the code is deployed but no final-notification logs appear for the request, check whether its required final stage was actually completed.

## Existing missed notifications

This update does not automatically replay old notifications or repair historical balances. After HR confirms that an existing request was approved and counted exactly once, HR can manually record its summary in #hr: employee, leave type, dates, duration, request ID and verified approver/acknowledger. Do not post medical documents or proof links. Label the message as a manual record of an existing approved request, not a new approval.

## Sources

Slack's official `chat.postMessage` reference documents channel access, private-channel membership and delivery errors: https://docs.slack.dev/reference/methods/chat.postMessage
