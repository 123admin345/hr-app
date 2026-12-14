const test = require('node:test');
const assert = require('node:assert/strict');
const { inspect } = require('node:util');
const { harness, submission, upload, approve } = require('./maternityHandler.test');
const { deliverFinalLeaveNotifications } = require('../src/utils/leaveNotifications');

const EMPLOYEE = 'UFICTEMP';
const MANAGER = 'UFICTMANAGER';
const ACKNOWLEDGER = 'UFICTACK';
const HR = 'CFICTHR';
const RAW_TOKEN = 'xoxb-fictitious-do-not-log-token';
const PROOF_URL = 'https://files.slack.com/fictitious-proof';
const REQUEST_ID = 'REQ-FICT-NOTIFICATIONS';

const messagesTo = (h, channel) => h.events
  .filter(([kind, payload]) => kind === 'message' && payload.channel === channel)
  .map(([, payload]) => payload);
const finalEmployeeMessages = (h) => messagesTo(h, EMPLOYEE)
  .filter(({ text = '' }) => /Leave has been (approved|confirmed after final acknowledgement)!/.test(text));

function assertNoProof(payload) {
  assert.doesNotMatch(JSON.stringify(payload), /https?:\/\/|files\.slack\.com|fictitious-proof|attachmentUrls|PENDING_UPLOAD/);
}

function assertSafeLogs(logs) {
  // inspect also includes Error.message/stack, which JSON.stringify(Error) would hide.
  const rendered = inspect(logs, { depth: null, maxStringLength: null });
  assert.doesNotMatch(rendered, /xox[baprs]-|https?:\/\/|files\.slack\.com|fictitious-proof|authorization/i);
  assert.ok(!rendered.includes(RAW_TOKEN));
  assert.ok(!rendered.includes(PROOF_URL));
}

function slackError(code) {
  return Object.assign(new Error(`Slack rejected delivery; token=${RAW_TOKEN}; proof=${PROOF_URL}`), {
    code: 'slack_webapi_platform_error',
    data: { error: code, token: RAW_TOKEN, file: { permalink: PROOF_URL } },
    request: { headers: { authorization: `Bearer ${RAW_TOKEN}` } },
  });
}

function assertDeliveryLog(logs, { requestId, recipient, destination, code }) {
  const matching = logs.filter(([label, details]) => label === '[leave-notification] Delivery failed'
    && details.recipient === recipient);
  assert.equal(matching.length, 1, `one structured ${recipient} failure log`);
  assert.deepEqual(matching[0][1], { requestId, recipient, destination, code, approvalStatus: 'Approved' });
}

function assertWarningLog(logs, requestId, actor, code) {
  const matching = logs.filter(([label]) => label === '[leave-notification] Delivery warning failed');
  assert.equal(matching.length, 1);
  assert.deepEqual(matching[0][1], { requestId, destination: actor, code, approvalStatus: 'Approved' });
}

function assertPrivateWarning(payload, requestId, actor) {
  assert.equal(payload.channel, actor);
  assert.ok(payload.text.includes(requestId));
  assert.match(payload.text, /recorded as Approved/);
  assert.match(payload.text, /balance update is saved/);
  assert.match(payload.text, /HR.*Slack app administrator/);
  assert.match(payload.text, /Do not approve again or resubmit/);
  assertNoProof(payload);
}

async function submitLeave(h, leaveType) {
  await submission(h, leaveType === 'Maternity' ? {} : {
    leaveType, startDate: '2026-11-15', endDate: '2026-11-16', notes: 'Fictional notification test',
  });
  assert.equal(h.requests.size, 1);
  return [...h.requests.keys()][0];
}

function acknowledge(h, requestId) {
  return h.handlers.acknowledge_leave({
    ack: h.ack,
    action: { value: JSON.stringify({ requestId }) },
    body: { user: { id: ACKNOWLEDGER }, channel: { id: 'DACK' }, message: { ts: '1.2' } },
    client: h.client,
    logger: h.logger,
  });
}

for (const leaveType of ['Annual', 'Sick', 'Hajj', 'Maternity']) {
  test(`${leaveType}: only final approval sends one HR message with type/ID and no proof links`, async () => {
    const h = harness();
    assert.equal(h.logger.info, undefined, 'the existing logger only implements error');
    const id = await submitLeave(h, leaveType);
    assert.equal(h.requests.get(id).status, leaveType === 'Annual' ? 'Pending' : 'Pending Documents');
    assert.equal(messagesTo(h, HR).length, 0);
    assert.equal(finalEmployeeMessages(h).length, 0);
    assert.equal(h.balanceWrites.length, 0);

    if (leaveType !== 'Annual') {
      await approve(h, id);
      assert.equal(h.requests.get(id).status, 'Pending Documents');
      assert.equal(messagesTo(h, HR).length, 0, 'waiting for proof is not final approval');
      assert.equal(h.balanceWrites.length, 0);
      await upload(h);
      assert.equal(h.requests.get(id).status, 'Pending');
      assert.ok(h.requests.get(id).attachmentUrls.includes(PROOF_URL));
      assert.equal(messagesTo(h, HR).length, 0, 'proof upload is not final approval');
      assert.equal(finalEmployeeMessages(h).length, 0);
      assert.equal(h.balanceWrites.length, 0);
    }

    await approve(h, id);
    assert.equal(h.requests.get(id).status, 'Approved');
    assert.equal(h.balanceWrites.length, 1);
    const hrMessages = messagesTo(h, HR);
    assert.equal(hrMessages.length, 1);
    assert.ok(hrMessages[0].text.includes(`${leaveType} Leave`));
    assert.ok(hrMessages[0].text.includes(id), 'fallback text includes request ID');
    assert.ok(JSON.stringify(hrMessages[0].blocks).includes(`${leaveType} Leave`));
    assert.ok(JSON.stringify(hrMessages[0].blocks).includes(id), 'blocks include request ID');
    assertNoProof(hrMessages[0]);
    assert.equal(finalEmployeeMessages(h).length, 1);

    const balanceSnapshot = JSON.stringify(h.balanceWrites);
    await approve(h, id);
    assert.equal(h.requests.get(id).status, 'Approved');
    assert.equal(JSON.stringify(h.balanceWrites), balanceSnapshot);
    assert.equal(messagesTo(h, HR).length, 1);
    assert.equal(finalEmployeeMessages(h).length, 1);
    assert.equal(h.logs.length, 0);
  });
}

const failureScenarios = [
  { name: 'employee DM failure still delivers HR', employeeCode: 'channel_not_found' },
  { name: 'HR failure still delivers employee DM and privately warns the actor', hrCode: 'not_in_channel' },
  { name: 'both recipient failures cannot undo approval', employeeCode: 'channel_not_found', hrCode: 'not_in_channel' },
  { name: 'both recipients and actor warning failing cannot undo approval', employeeCode: 'channel_not_found', hrCode: 'not_in_channel', warningCode: 'account_inactive' },
];

for (const twoLevel of [false, true]) {
  for (const scenario of failureScenarios) {
    test(`Sick ${twoLevel ? 'final acknowledgement' : 'final approval'}: ${scenario.name}; repeated action does not duplicate`, async () => {
      const h = harness(twoLevel ? {
        employeeChanges: { leaveApprovalRoute: '2-Level', finalAcknowledgerSlackId: ACKNOWLEDGER },
      } : {});
      const id = await submitLeave(h, 'Sick');
      await upload(h);
      assert.equal(h.requests.get(id).status, 'Pending');
      assert.equal(messagesTo(h, HR).length, 0);
      if (twoLevel) {
        await approve(h, id);
        assert.equal(h.requests.get(id).status, 'Pending Final Acknowledgement');
        assert.equal(messagesTo(h, HR).length, 0, 'manager approval must not notify HR on a two-level route');
        assert.equal(finalEmployeeMessages(h).length, 0);
        assert.equal(h.balanceWrites.length, 0);
        assert.equal(messagesTo(h, ACKNOWLEDGER).length, 1, 'final acknowledgement is requested');
      }

      // Install faults only after submission, proof routing, and any intermediate approval.
      const actor = twoLevel ? ACKNOWLEDGER : MANAGER;
      const faults = { [EMPLOYEE]: scenario.employeeCode, [HR]: scenario.hrCode, [actor]: scenario.warningCode };
      const attempts = [];
      const delivered = [];
      const originalPost = h.client.chat.postMessage;
      h.client.chat.postMessage = async (payload) => {
        attempts.push(payload);
        assert.equal(h.requests.get(id).status, 'Approved', 'approval is persisted before any final notification');
        assert.equal(h.balanceWrites.length, 1, 'balance is saved before any final notification');
        if (faults[payload.channel]) throw slackError(faults[payload.channel]);
        const result = await originalPost(payload);
        delivered.push(payload);
        return result;
      };
      const finish = () => twoLevel ? acknowledge(h, id) : approve(h, id);
      await assert.doesNotReject(finish);

      assert.equal(h.requests.get(id).status, 'Approved');
      assert.deepEqual(h.balanceWrites, [{ row: 2, field: 'sickUsed', value: 4 }]);
      assert.equal(h.employee.sickUsed, 4);
      assert.equal(h.employee.annualUsed, 6);
      assert.equal(h.employee.annualRemaining, 15);
      if (twoLevel) assert.ok(h.requests.get(id).finalAcknowledgement.includes(ACKNOWLEDGER));
      assert.equal(attempts.filter((p) => p.channel === EMPLOYEE).length, 1);
      const hrAttempts = attempts.filter((p) => p.channel === HR);
      assert.equal(hrAttempts.length, 1, 'employee failure cannot skip the HR attempt');
      assert.ok(hrAttempts[0].text.includes('Sick Leave'));
      assert.ok(hrAttempts[0].text.includes(id));
      assertNoProof(hrAttempts[0]);
      assert.equal(delivered.filter((p) => p.channel === HR).length, scenario.hrCode ? 0 : 1);
      assert.equal(delivered.filter((p) => p.channel === EMPLOYEE).length, scenario.employeeCode ? 0 : 1);

      const warnings = attempts.filter((p) => p.channel === actor);
      assert.equal(warnings.length, 1);
      assertPrivateWarning(warnings[0], id, actor);
      if (scenario.hrCode) {
        assert.ok(warnings[0].text.includes(scenario.hrCode));
        assert.match(warnings[0].text, /HR-channel notification was not delivered/);
        assertDeliveryLog(h.logs, { requestId: id, recipient: 'hr', destination: HR, code: scenario.hrCode });
      } else {
        assert.match(warnings[0].text, /HR-channel notification was delivered/);
      }
      if (scenario.employeeCode) {
        assertDeliveryLog(h.logs, { requestId: id, recipient: 'employee', destination: EMPLOYEE, code: scenario.employeeCode });
      }
      if (scenario.warningCode) assertWarningLog(h.logs, id, actor, scenario.warningCode);
      assert.equal(h.logs.length, [scenario.employeeCode, scenario.hrCode, scenario.warningCode].filter(Boolean).length);
      assertSafeLogs(h.logs);

      const attemptsBeforeRepeat = attempts.length;
      const logsBeforeRepeat = h.logs.length;
      await assert.doesNotReject(finish);
      assert.equal(h.requests.get(id).status, 'Approved');
      assert.deepEqual(h.balanceWrites, [{ row: 2, field: 'sickUsed', value: 4 }]);
      assert.equal(attempts.length, attemptsBeforeRepeat, 'repeat neither resends notifications nor warning');
      assert.equal(h.logs.length, logsBeforeRepeat);
    });
  }
}

function directHarness(responses = {}) {
  const attempts = [];
  const logs = [];
  const logger = { error: (...args) => logs.push(args) };
  const client = { chat: { postMessage: async (payload) => {
    attempts.push(payload);
    const response = responses[payload.channel];
    if (response instanceof Error) throw response;
    return response || { ok: true, channel: payload.channel, ts: '1.2' };
  } } };
  return {
    attempts, logs,
    options: {
      client, logger, requestId: REQUEST_ID, finalActorId: MANAGER,
      employeeMessage: { channel: EMPLOYEE, text: 'Your Sick Leave has been approved!' },
      hrMessage: { channel: HR, text: `Sick Leave Approved — ${REQUEST_ID}` },
    },
  };
}

test('helper: missing hrMessage logs HR_CHANNEL_ID_MISSING and privately warns the final actor with error-only logger', async () => {
  const h = directHarness();
  delete h.options.hrMessage;
  const result = await deliverFinalLeaveNotifications(h.options);
  assert.deepEqual(result, { employeeDelivered: true, hrDelivered: false });
  assert.deepEqual(h.attempts.map((p) => p.channel), [EMPLOYEE, MANAGER]);
  assertDeliveryLog(h.logs, { requestId: REQUEST_ID, recipient: 'hr', destination: 'not_configured', code: 'HR_CHANNEL_ID_MISSING' });
  assert.equal(h.logs.length, 1);
  assertPrivateWarning(h.attempts[1], REQUEST_ID, MANAGER);
  assert.match(h.attempts[1].text, /HR_CHANNEL_ID_MISSING/);
  assertSafeLogs(h.logs);
});

for (const failedRecipients of [[EMPLOYEE], [HR], [EMPLOYEE, HR], [EMPLOYEE, HR, MANAGER]]) {
  test(`helper: Slack ok:false is rejected for ${failedRecipients.join(', ')} without logging raw responses`, async () => {
    const codes = { [EMPLOYEE]: 'channel_not_found', [HR]: 'not_in_channel', [MANAGER]: 'account_inactive' };
    const responses = Object.fromEntries(failedRecipients.map((channel) => [channel, {
      ok: false, error: codes[channel], token: RAW_TOKEN, file: { permalink: PROOF_URL },
      response_metadata: { messages: [`Bearer ${RAW_TOKEN}`, PROOF_URL] },
    }]));
    const h = directHarness(responses);
    const result = await deliverFinalLeaveNotifications(h.options);
    assert.deepEqual(result, {
      employeeDelivered: !failedRecipients.includes(EMPLOYEE),
      hrDelivered: !failedRecipients.includes(HR),
    });
    assert.deepEqual(h.attempts.map((p) => p.channel), [EMPLOYEE, HR, MANAGER]);
    for (const [channel, recipient] of [[EMPLOYEE, 'employee'], [HR, 'hr']]) {
      if (failedRecipients.includes(channel)) {
        assertDeliveryLog(h.logs, { requestId: REQUEST_ID, recipient, destination: channel, code: codes[channel] });
      }
    }
    if (failedRecipients.includes(MANAGER)) assertWarningLog(h.logs, REQUEST_ID, MANAGER, codes[MANAGER]);
    assert.equal(h.logs.length, failedRecipients.length);
    assertPrivateWarning(h.attempts[2], REQUEST_ID, MANAGER);
    assertSafeLogs(h.logs);
  });
}

test('helper: rejected Slack errors log only request/destination/code, never raw tokens, proof URLs, or Error messages', async () => {
  const h = directHarness({ [EMPLOYEE]: slackError('channel_not_found'), [HR]: slackError('not_in_channel') });
  const result = await deliverFinalLeaveNotifications(h.options);
  assert.deepEqual(result, { employeeDelivered: false, hrDelivered: false });
  assertDeliveryLog(h.logs, { requestId: REQUEST_ID, recipient: 'employee', destination: EMPLOYEE, code: 'channel_not_found' });
  assertDeliveryLog(h.logs, { requestId: REQUEST_ID, recipient: 'hr', destination: HR, code: 'not_in_channel' });
  assert.equal(h.logs.length, 2);
  assertPrivateWarning(h.attempts[2], REQUEST_ID, MANAGER);
  assertSafeLogs(h.logs);
});
