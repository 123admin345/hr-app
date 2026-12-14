const { notificationErrorCode } = require('./leaveNotifications');

function requireSlackSuccess(result) {
  if (result?.ok === false) {
    const error = new Error('Slack did not accept the message.');
    error.code = result.error || 'delivery_failed';
    throw error;
  }
  return result;
}

// This helper never writes request state or balances. The caller must save the
// completed approval and next pending stage before invoking it. Do not retry a
// post automatically: a timeout can mean Slack accepted it but the reply was lost.
async function deliverIntermediateLeaveHandoff({
  client, logger = console, request, actorId, nextApproverId, nextStage,
  sendNextStage, updateActorMessage,
}) {
  let handoffDelivered = false;
  let handoffCode = '';
  try {
    requireSlackSuccess(await sendNextStage());
    handoffDelivered = true;
    logger.info?.('[leave-handoff] Delivered', {
      requestId: request.requestId, destination: nextApproverId, stage: nextStage.key, status: request.status,
    });
  } catch (error) {
    handoffCode = notificationErrorCode(error);
    logger.error('[leave-handoff] Delivery failed', {
      requestId: request.requestId, destination: nextApproverId, stage: nextStage.key,
      status: request.status, code: handoffCode,
    });
  }

  // A failed employee DM must not prevent the completed manager message from
  // replacing the old buttons. Neither failure may roll back the saved approval.
  const results = await Promise.allSettled([
    updateActorMessage(handoffDelivered),
    client.chat.postMessage({
      channel: request.slackUserId,
      text: handoffDelivered
        ? `Your ${request.leaveType} Leave request (${request.requestId}) has an approval recorded and has been sent to the ${nextStage.label} for ${nextStage.actionType === 'acknowledgement' ? 'final acknowledgement' : 'the next approval'}. It is not yet finally approved.`
        : `An approval for your ${request.leaveType} Leave request (${request.requestId}) is saved, but the next-level Slack delivery could not be confirmed. The request remains ${request.status}; it is not yet finally approved. Please contact HR with this request ID. Do not submit another request.`,
    }).then(requireSlackSuccess),
  ]);
  const actorMessageUpdated = results[0].status === 'fulfilled' && results[0].value !== false;
  if (results[1].status === 'rejected') {
    logger.error('[leave-handoff] Employee update failed', {
      requestId: request.requestId, destination: request.slackUserId,
      status: request.status, code: notificationErrorCode(results[1].reason),
    });
  }

  if (!handoffDelivered || !actorMessageUpdated) {
    try {
      requireSlackSuccess(await client.chat.postMessage({
        channel: actorId,
        text: `Your approval for leave request ${request.requestId} is saved. ${handoffDelivered
          ? `The request was delivered to the ${nextStage.label}, but the old message could not be updated.`
          : `Delivery to the ${nextStage.label} could not be confirmed (${handoffCode}).`} Current saved status: ${request.status}. No leave balance was deducted at this intermediate step. Please ask HR/the Slack app administrator to check this existing request and [leave-handoff] logs. Do not approve again, reset its status, or resubmit the leave.`,
      }));
    } catch (error) {
      logger.error('[leave-handoff] Actor warning failed', {
        requestId: request.requestId, destination: actorId,
        status: request.status, code: notificationErrorCode(error),
      });
    }
  }
  return { handoffDelivered, actorMessageUpdated };
}

module.exports = { deliverIntermediateLeaveHandoff, requireSlackSuccess };
