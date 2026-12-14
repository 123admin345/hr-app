const test = require('node:test');
const assert = require('node:assert/strict');
const { inspect } = require('node:util');
// Importing this harness intentionally registers its existing maternity tests.
const { harness, submission, upload, approve, proofEvent } = require('./maternityHandler.test');

const EMPLOYEE = 'UFICTEMP';
const MANAGER = 'UFICTMANAGER';
const DEPARTMENT = 'UFICTDEPT';
const ACKNOWLEDGER = 'UFICTACK';
const HR = 'CFICTHR';
const RAW_TOKEN = 'xoxb-FICTITIOUS-DO-NOT-LOG-LEAVE-HANDOFF';
const MEDICAL_URL = 'https://files.slack.com/fictitious-private-medical-proof.pdf';
const RESPONSE_URL = `https://hooks.slack.com/actions/FICTITIOUS/${RAW_TOKEN}`;
const STARTING_BALANCES = { annualUsed: 6, annualRemaining: 15, sickUsed: 2, hajjUsed: 0, maternityUsed: 0 };
const clone = (value) => JSON.parse(JSON.stringify(value));
const text = (payload) => JSON.stringify(payload);
const messagesTo = (h, channel) => h.events.filter(([kind, payload]) => kind === 'message' && payload.channel === channel).map(([, payload]) => payload);
const updatesAt = (h, channel = 'DMANAGER') => h.events.filter(([kind, payload]) => kind === 'message_update' && payload.channel === channel).map(([, payload]) => payload);
const buttons = (payload) => (payload.blocks || []).flatMap((block) => block.elements || []).filter((element) => element.type === 'button');
const balances = (h) => Object.fromEntries(Object.keys(STARTING_BALANCES).map((field) => [field, h.employee[field]]));

function assertNoActions(payload) {
  assert.ok(payload, 'the original manager message must be replaced');
  assert.equal(buttons(payload).length, 0, 'a completed/stale manager message must have no buttons');
  assert.equal((payload.blocks || []).some((block) => block.type === 'actions'), false);
}

function assertNoBalancesOrHr(h) {
  assert.equal(h.balanceWrites.length, 0, 'intermediate approvals must not write balances');
  assert.deepEqual(balances(h), STARTING_BALANCES);
  assert.equal(messagesTo(h, HR).length, 0, 'HR is notified only after final acknowledgement');
}

function assertSafeErrors(h, requestId, expectedCodes) {
  assert.ok(h.logs.length > 0, 'logger.error must capture the injected failures');
  const logged = inspect(h.logs, { depth: null, maxArrayLength: null });
  assert.equal(logged.includes(RAW_TOKEN), false, 'logs must not expose a raw Slack token');
  assert.equal(logged.includes(MEDICAL_URL), false, 'logs must not expose a medical proof URL');
  assert.equal(logged.includes(RESPONSE_URL), false, 'logs must not expose a response_url');
  for (const code of expectedCodes) {
    assert.ok(h.logs.some((args) => args.some((arg) => arg && typeof arg === 'object'
      && arg.requestId === requestId && arg.code === code)), `logger.error must include safe requestId and code ${code}`);
  }
}

function sensitiveSlackError(code) {
  const error = new Error(`Fictitious Slack failure ${RAW_TOKEN}; medical attachment ${MEDICAL_URL}; responder ${RESPONSE_URL}`);
  error.code = 'slack_webapi_platform_error';
  error.data = { ok: false, error: code, token: RAW_TOKEN, medicalUrl: MEDICAL_URL, response_url: RESPONSE_URL };
  return error;
}

async function readyRequest(leaveType = 'Maternity') {
  const h = harness({ employeeChanges: {
    leaveApprovalRoute: '3-Level', departmentHeadSlackId: DEPARTMENT, finalAcknowledgerSlackId: ACKNOWLEDGER,
  } });
  await submission(h, { leaveType, startDate: '2026-11-15', endDate: '2026-11-16' });
  assert.equal(h.requests.size, 1);
  const id = [...h.requests.keys()][0];
  if (leaveType !== 'Annual') {
    assert.equal(h.requests.get(id).status, 'Pending Documents');
    await upload(h, proofEvent({ files: [{ name: 'fictional-medical-proof.pdf', mimetype: 'application/pdf', permalink: MEDICAL_URL }] }));
  }
  assert.equal(h.requests.get(id).status, 'Pending');
  assert.equal(messagesTo(h, MANAGER).length, 1);
  return { h, id, originalMessage: messagesTo(h, MANAGER)[0] };
}

async function click(h, id, { user = MANAGER, stageKey, actionId = 'approve_leave', channel = 'DMANAGER', respond, responseUrl } = {}) {
  const value = { requestId: id, ...(stageKey ? { stageKey } : {}) };
  return h.handlers[actionId]({
    ack: h.ack,
    action: { value: JSON.stringify(value) },
    body: {
      user: { id: user }, channel: { id: channel }, message: { ts: '1.2' },
      ...(responseUrl ? { response_url: responseUrl } : {}),
    },
    client: h.client, logger: h.logger, ...(respond ? { respond } : {}),
  });
}

function assertStageButtons(payload, id, stageKey, actionIds) {
  const actionButtons = buttons(payload);
  assert.deepEqual(Array.from(actionButtons, (button) => button.action_id), actionIds);
  const expectedStatus = { direct_manager: 'Pending', department_head: 'Pending Department Head Approval', final_acknowledger: 'Pending Final Acknowledgement' }[stageKey];
  for (const button of actionButtons) assert.deepEqual(JSON.parse(button.value), { requestId: id, stageKey, expectedStatus });
}

async function departmentApproves(h, id) {
  return click(h, id, { user: DEPARTMENT, stageKey: 'department_head', channel: 'DDEPARTMENT' });
}

async function finalAcknowledges(h, id) {
  return click(h, id, { user: ACKNOWLEDGER, stageKey: 'final_acknowledger', actionId: 'acknowledge_leave', channel: 'DACK' });
}

for (const leaveType of ['Annual', 'Sick', 'Hajj', 'Maternity']) {
  test(`handoff: ${leaveType} uses manager -> department -> final ACK, counts once, and notifies HR without proof only at the end`, async () => {
    const { h, id, originalMessage } = await readyRequest(leaveType);
    assertStageButtons(originalMessage, id, 'direct_manager', ['approve_leave', 'reject_leave']);
    assertNoBalancesOrHr(h);

    // The old requestId-only action remains supported for its legitimate first click.
    await approve(h, id);
    let request = h.requests.get(id);
    assert.equal(request.status, 'Pending Department Head Approval');
    assert.match(request.directManagerApproval, /UFICTMANAGER/);
    assert.equal(request.departmentHeadApproval, undefined);
    assertNoBalancesOrHr(h);
    assert.equal(messagesTo(h, DEPARTMENT).length, 1);
    assert.equal(messagesTo(h, ACKNOWLEDGER).length, 0);
    assertStageButtons(messagesTo(h, DEPARTMENT)[0], id, 'department_head', ['approve_leave', 'reject_leave']);
    assertNoActions(updatesAt(h).at(-1));
    assert.match(text(updatesAt(h).at(-1)), /Department Head/);

    await departmentApproves(h, id);
    request = h.requests.get(id);
    assert.equal(request.status, 'Pending Final Acknowledgement');
    assert.match(request.directManagerApproval, /UFICTMANAGER/);
    assert.match(request.departmentHeadApproval, /UFICTDEPT/);
    assert.equal(request.finalAcknowledgement, undefined);
    assertNoBalancesOrHr(h);
    assert.equal(messagesTo(h, ACKNOWLEDGER).length, 1);
    assertStageButtons(messagesTo(h, ACKNOWLEDGER)[0], id, 'final_acknowledger', ['acknowledge_leave']);
    assertNoActions(updatesAt(h, 'DDEPARTMENT').at(-1));

    await finalAcknowledges(h, id);
    request = h.requests.get(id);
    assert.equal(request.status, 'Approved');
    assert.match(request.finalAcknowledgement, /UFICTACK/);
    assert.equal(h.balanceWrites.length, 1);
    const expected = { ...STARTING_BALANCES };
    if (leaveType === 'Annual') { expected.annualUsed += 2; expected.annualRemaining -= 2; }
    if (leaveType === 'Sick') expected.sickUsed += 2;
    if (leaveType === 'Hajj') expected.hajjUsed = 1;
    if (leaveType === 'Maternity') expected.maternityUsed = 92;
    assert.deepEqual(balances(h), expected);
    const hrMessages = messagesTo(h, HR);
    assert.equal(hrMessages.length, 1);
    assert.ok(text(hrMessages[0]).includes(id));
    assert.match(text(hrMessages[0]), /Final acknowledgement/);
    assert.equal(text(hrMessages[0]).includes(MEDICAL_URL), false, 'HR notifications must omit proof links');
    assert.doesNotMatch(text(hrMessages[0]), /files\.slack\.com|fictional-medical-proof/);
    assertNoActions(hrMessages[0]);
    assertNoActions(updatesAt(h, 'DACK').at(-1));

    const completedRequest = clone(request);
    await finalAcknowledges(h, id);
    await approve(h, id);
    await departmentApproves(h, id);
    assert.deepEqual(clone(h.requests.get(id)), completedRequest);
    assert.deepEqual(balances(h), expected);
    assert.equal(h.balanceWrites.length, 1, 'repeated actions cannot deduct balances again');
    assert.equal(messagesTo(h, HR).length, 1, 'repeated actions cannot notify HR again');
    assert.equal(messagesTo(h, DEPARTMENT).length, 1);
    assert.equal(messagesTo(h, ACKNOWLEDGER).length, 1);
    assert.equal(h.logs.length, 0);
  });
}

for (const pendingAt of ['department', 'final acknowledgement']) {
  for (const legacy of [true, false]) {
    test(`handoff: stale ${legacy ? 'legacy requestId-only' : 'stage-keyed'} direct-manager Approve during ${pendingAt} cleans the old message without reapproving or resending`, async () => {
      const { h, id } = await readyRequest();
      await approve(h, id);
      if (pendingAt === 'final acknowledgement') await departmentApproves(h, id);
      const expectedStatus = pendingAt === 'department' ? 'Pending Department Head Approval' : 'Pending Final Acknowledgement';
      const beforeRequest = clone(h.requests.get(id));
      const claimsBefore = h.events.filter(([kind]) => kind === 'claim').length;
      const messagesBefore = h.events.filter(([kind]) => kind === 'message').length;
      const updatesBefore = updatesAt(h).length;
      if (legacy) await approve(h, id);
      else await click(h, id, { stageKey: 'direct_manager' });
      assert.equal(h.requests.get(id).status, expectedStatus);
      assert.deepEqual(clone(h.requests.get(id)), beforeRequest, 'the saved earlier approval and current stage must not change');
      assert.equal(h.events.filter(([kind]) => kind === 'claim').length, claimsBefore);
      assert.equal(h.events.filter(([kind]) => kind === 'message').length, messagesBefore, 'a stale click must not resend, notify, or ask for another approval');
      assert.equal(updatesAt(h).length, updatesBefore + 1);
      const cleaned = updatesAt(h).at(-1);
      assertNoActions(cleaned);
      assert.ok(text(cleaned).includes(id));
      assert.match(text(cleaned), /earlier approval is already recorded/);
      assert.match(text(cleaned), /has not resent it or recorded another approval/);
      assertNoBalancesOrHr(h);
      assert.equal(h.logs.length, 0);
    });
  }
}

for (const failureMode of ['throws', 'returns ok:false']) {
  test(`handoff: department post ${failureMode} preserves approval and pending status, avoids false delivery claims, and warns safely`, async () => {
    const { h, id } = await readyRequest();
    const post = h.client.chat.postMessage;
    let departmentAttempts = 0;
    h.client.chat.postMessage = async (payload) => {
      if (payload.channel === DEPARTMENT) {
        departmentAttempts++;
        if (failureMode === 'throws') throw sensitiveSlackError('channel_not_found');
        return { ok: false, error: 'channel_not_found', token: RAW_TOKEN, medicalUrl: MEDICAL_URL };
      }
      return post(payload);
    };
    const employeeMessagesBefore = messagesTo(h, EMPLOYEE).length;
    await approve(h, id);
    const saved = h.requests.get(id);
    assert.equal(saved.status, 'Pending Department Head Approval');
    assert.match(saved.directManagerApproval, /UFICTMANAGER/);
    assert.equal(saved.departmentHeadApproval, undefined);
    assert.equal(departmentAttempts, 1);
    assert.equal(messagesTo(h, DEPARTMENT).length, 0);
    assertNoBalancesOrHr(h);

    const employeeMessages = messagesTo(h, EMPLOYEE).slice(employeeMessagesBefore);
    assert.equal(employeeMessages.length, 1);
    assert.match(text(employeeMessages[0]), /approval.*saved/i);
    assert.match(text(employeeMessages[0]), /delivery could not be confirmed/);
    assert.doesNotMatch(text(employeeMessages[0]), /has been sent|has been forwarded|was sent|was forwarded/i);
    const managerUpdate = updatesAt(h).at(-1);
    assertNoActions(managerUpdate);
    assert.match(text(managerUpdate), /approval is saved/);
    assert.match(text(managerUpdate), /delivery.*could not be confirmed/i);
    assert.doesNotMatch(text(managerUpdate), /has been sent|Leave Approval Forwarded/);
    const warnings = messagesTo(h, MANAGER).slice(1);
    assert.equal(warnings.length, 1);
    assert.ok(warnings[0].text.includes(id));
    assert.match(warnings[0].text, /channel_not_found/);
    assert.match(warnings[0].text, /Do not approve again/);
    assertNoActions(warnings[0]);
    assertSafeErrors(h, id, ['channel_not_found']);

    const savedBeforeRetry = clone(saved);
    await approve(h, id);
    assert.deepEqual(clone(h.requests.get(id)), savedBeforeRetry);
    assert.equal(departmentAttempts, 1, 'a repeated manager click must not automatically retry an uncertain delivery');
    assertNoBalancesOrHr(h);
  });
}

test('handoff: employee DM failure after department delivery cannot prevent the original manager message final update', async () => {
  const { h, id } = await readyRequest();
  const post = h.client.chat.postMessage;
  let employeeAttempts = 0;
  h.client.chat.postMessage = async (payload) => {
    if (payload.channel === EMPLOYEE) { employeeAttempts++; throw sensitiveSlackError('cannot_dm_employee'); }
    return post(payload);
  };
  await approve(h, id);
  assert.equal(employeeAttempts, 1);
  assert.equal(messagesTo(h, DEPARTMENT).length, 1);
  assert.equal(h.requests.get(id).status, 'Pending Department Head Approval');
  assert.match(h.requests.get(id).directManagerApproval, /UFICTMANAGER/);
  const managerUpdates = updatesAt(h);
  assert.ok(managerUpdates.length >= 2, 'both processing and saved handoff states must replace the manager message');
  assert.match(text(managerUpdates.at(-1)), /has been sent to the Department Head/);
  assert.doesNotMatch(text(managerUpdates.at(-1)), /Leave Decision Processing/);
  assertNoActions(managerUpdates.at(-1));
  assertNoBalancesOrHr(h);
  assertSafeErrors(h, id, ['cannot_dm_employee']);
});

test('handoff: failed chat.update uses the passed Bolt respond and body.response_url to replace_original without blocking department delivery', async () => {
  const { h, id } = await readyRequest();
  const replacements = [];
  let updateAttempts = 0;
  h.client.chat.update = async () => { updateAttempts++; throw sensitiveSlackError('cant_update_message'); };
  const respond = async (payload) => { replacements.push(payload); return { ok: true }; };
  await click(h, id, { stageKey: 'direct_manager', respond, responseUrl: RESPONSE_URL });
  assert.ok(updateAttempts >= 2);
  assert.equal(replacements.length, updateAttempts);
  for (const replacement of replacements) {
    assert.equal(replacement.replace_original, true);
    assertNoActions(replacement);
    assert.equal(text(replacement).includes(RESPONSE_URL), false, 'response URLs must not be copied into message payloads');
  }
  assert.match(text(replacements.at(-1)), /has been sent to the Department Head/);
  assert.equal(messagesTo(h, DEPARTMENT).length, 1);
  assert.equal(messagesTo(h, MANAGER).length, 1, 'successful response_url replacement needs no extra manager warning');
  assert.equal(h.requests.get(id).status, 'Pending Department Head Approval');
  assert.match(h.requests.get(id).directManagerApproval, /UFICTMANAGER/);
  assertNoBalancesOrHr(h);
  assertSafeErrors(h, id, ['cant_update_message']);
});

test('handoff: both chat.update and Bolt respond failing do not block department delivery or roll back the saved approval', async () => {
  const { h, id } = await readyRequest();
  let updateAttempts = 0;
  let responseAttempts = 0;
  h.client.chat.update = async () => { updateAttempts++; throw sensitiveSlackError('cant_update_message'); };
  const respond = async () => { responseAttempts++; throw sensitiveSlackError('response_url_failed'); };
  await click(h, id, { stageKey: 'direct_manager', respond, responseUrl: RESPONSE_URL });
  assert.ok(updateAttempts >= 2);
  assert.equal(responseAttempts, updateAttempts);
  assert.equal(messagesTo(h, DEPARTMENT).length, 1, 'message cleanup failures must not stop the next-stage delivery');
  assert.equal(h.requests.get(id).status, 'Pending Department Head Approval');
  assert.match(h.requests.get(id).directManagerApproval, /UFICTMANAGER/);
  const employeeUpdate = messagesTo(h, EMPLOYEE).at(-1);
  assert.match(text(employeeUpdate), /has been sent to the Department Head/);
  const warnings = messagesTo(h, MANAGER).slice(1);
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0].text.includes(id));
  assert.match(warnings[0].text, /delivered to the Department Head/);
  assert.match(warnings[0].text, /old message could not be updated/);
  assert.match(warnings[0].text, /Do not approve again/);
  assertNoActions(warnings[0]);
  assertNoBalancesOrHr(h);
  assertSafeErrors(h, id, ['cant_update_message', 'response_url_failed']);

  await click(h, id, { stageKey: 'direct_manager', respond, responseUrl: RESPONSE_URL });
  assert.equal(messagesTo(h, DEPARTMENT).length, 1, 'even repeated failed cleanup must not resend the handoff');
  assertNoBalancesOrHr(h);
  assertSafeErrors(h, id, ['cant_update_message', 'response_url_failed']);
});
