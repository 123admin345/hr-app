const { formatDate } = require('./dates');
const { markdownSectionBlocks } = require('./slackBlocks');

function processedDecisionBlocks({
  status,
  leaveType,
  slackUserId,
  employeeName,
  startDate,
  endDate,
  totalDays,
  managerId,
  reason = '',
  approvalHistory = '',
  nextStageLabel = '',
  nextStageActionType = '',
  finalActionType = '',
  handoffDelivered = true,
  requestId = '',
}) {
  const { leaveDurationLabel } = require('./maternityLeave');
  const processing = /Processing$/.test(status) || status === 'Rejection Processing';
  const approved = status === 'Approved';
  const rejected = status === 'Rejected';
  const cancelled = status === 'Cancelled';
  const forwarded = status === 'Pending Department Head Approval' || status === 'Pending Final Acknowledgement';
  const acknowledged = approved && finalActionType === 'acknowledgement';
  const icon = processing ? '⏳' : forwarded || approved ? '✅' : rejected ? '❌' : cancelled ? '🚫' : 'ℹ️';
  const title = processing
    ? 'Leave Decision Processing'
    : forwarded
      ? handoffDelivered === true ? 'Leave Approval Forwarded' : 'Approval Recorded — Next Step Pending'
      : acknowledged
        ? 'Leave Confirmed'
        : approved
          ? 'Leave Approved'
          : rejected
            ? 'Leave Rejected'
            : cancelled
              ? 'Leave Cancelled'
              : 'Leave Status Updated';
  const decisionText = processing
    ? 'This action is being processed. The action button has been removed to prevent duplicate notifications.'
    : forwarded
      ? handoffDelivered === true
        ? `Thank you for approving this request. It has been sent to the ${nextStageLabel || (status.includes('Department') ? 'Department Head' : 'Final Acknowledger')} for ${nextStageActionType === 'acknowledgement' ? 'final acknowledgement' : 'the next approval'}.`
        : handoffDelivered === false
          ? 'Your approval is saved, but delivery to the next person could not be confirmed. Please contact HR with the request ID. Do not approve again or submit another request. No balance was deducted at this intermediate step.'
          : 'Your earlier approval is already recorded. This old message no longer requires action. The request is waiting at the next saved stage; this click has not resent it or recorded another approval. If the next person has no message, contact HR with the request ID.'
      : acknowledged
        ? 'Thank you for acknowledging this request. The required approvals were already complete. The employee and HR have been notified that the leave is confirmed.'
        : approved
          ? 'Thank you for approving this request. The employee and HR have been notified.'
          : rejected
            ? 'This leave request has been rejected. The employee has been notified with your feedback.'
            : cancelled
              ? 'This leave request was cancelled before it started. The employee, manager, and HR have been notified.'
              : `This leave request is now marked as ${status}.`;
  const decisionLabel = cancelled
    ? 'Status confirmed by'
    : approved || rejected || processing || forwarded
      ? acknowledged ? 'Acknowledged by' : 'Decision by'
      : 'Updated by';

  return markdownSectionBlocks(`${icon} *${title}*\n\n*Employee:* <@${slackUserId}> (${employeeName})\n*Leave Type:* ${leaveType} Leave\n*Dates:* ${formatDate(startDate)} → ${formatDate(endDate)} *(${leaveDurationLabel(leaveType, totalDays)})*${requestId ? `\n*Request ID:* ${requestId}` : ''}\n*${decisionLabel}:* <@${managerId}>${approvalHistory ? `\n\n*Route History:*\n${approvalHistory}` : ''}${reason ? `\n*Notes:*\n> ${reason}` : ''}\n\n${decisionText}`);
}

module.exports = { processedDecisionBlocks };
