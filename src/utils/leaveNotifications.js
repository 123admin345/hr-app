// Delivery failures must not undo an already persisted leave approval or cause
// balances to be counted again. This helper only sends messages; it never edits
// leave records or employee balances and intentionally does not auto-resend.
function notificationErrorCode(error) {
  const raw = error?.data?.error || error?.code || 'delivery_failed';
  // Do not write raw Slack responses, tokens, employee notes or file URLs to logs.
  return String(raw).replace(/[^a-zA-Z0-9_:-]/g, '').slice(0, 80) || 'delivery_failed';
}

async function postNotification(client, message) {
  const result = await client.chat.postMessage(message);
  if (result?.ok === false) {
    const error = new Error('Slack did not accept the notification.');
    error.code = result.error || 'delivery_failed';
    throw error;
  }
  return result;
}

async function deliverFinalLeaveNotifications({ client, logger = console, requestId, finalActorId, employeeMessage, hrMessage }) {
  const results = await Promise.allSettled([
    postNotification(client, employeeMessage),
    hrMessage ? postNotification(client, hrMessage) : Promise.reject({ code: 'HR_CHANNEL_ID_MISSING' }),
  ]);
  const employeeDelivered = results[0].status === 'fulfilled';
  const hrDelivered = results[1].status === 'fulfilled';
  const destinations = [employeeMessage.channel, hrMessage?.channel || 'not_configured'];

  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      logger.error('[leave-notification] Delivery failed', {
        requestId,
        recipient: index === 0 ? 'employee' : 'hr',
        destination: destinations[index],
        code: notificationErrorCode(result.reason),
        approvalStatus: 'Approved',
      });
    } else if (logger.info) {
      logger.info('[leave-notification] Delivered', {
        requestId,
        recipient: index === 0 ? 'employee' : 'hr',
        destination: destinations[index],
      });
    }
  });

  // Give the person who completed the final step an actionable private warning.
  // Never repost proof links or documents and never ask for another approval.
  if ((!hrDelivered || !employeeDelivered) && finalActorId) {
    const hrCode = hrDelivered ? '' : notificationErrorCode(results[1].reason);
    const problem = !hrDelivered
      ? `The HR-channel notification was not delivered (${hrCode}).${!employeeDelivered ? ' The employee notification also failed.' : ''}`
      : 'The employee notification was not delivered. The HR-channel notification was delivered.';
    try {
      await postNotification(client, {
        channel: finalActorId,
        text: `Leave request ${requestId} is recorded as Approved and its balance update is saved. ${problem} Please ask HR/the Slack app administrator to check the existing request and notification logs. Do not approve again or resubmit this leave; doing so could count the same days twice.`,
      });
    } catch (error) {
      logger.error('[leave-notification] Delivery warning failed', {
        requestId,
        destination: finalActorId,
        code: notificationErrorCode(error),
        approvalStatus: 'Approved',
      });
    }
  }

  return { employeeDelivered, hrDelivered };
}

module.exports = { deliverFinalLeaveNotifications, notificationErrorCode };
