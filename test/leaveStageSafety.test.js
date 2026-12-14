const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { ExpressReceiver } = require('@slack/bolt');
const { HTTPResponseAck } = require('@slack/bolt/dist/receivers/HTTPResponseAck');
const { harness, submission, approve } = require('./maternityHandler.test');
const { processedDecisionBlocks } = require('../src/utils/leaveDecision');

const MANAGER = 'UFICTMANAGER';
const DEPARTMENT = 'UFICTDEPT';
const ACK = 'UFICTACK';
function threeLevel(changes = {}) {
  return harness({ employeeChanges: { leaveApprovalRoute: '3-Level', departmentHeadSlackId: DEPARTMENT, finalAcknowledgerSlackId: ACK, ...changes } });
}
async function annual(h) {
  await submission(h, { leaveType: 'Annual', startDate: '2026-11-15', endDate: '2026-11-16' });
  return [...h.requests.keys()][0];
}
function action(h, id, user, stageKey, actionId = 'approve_leave', extra = {}) {
  return h.handlers[actionId]({ ack: h.ack, action: { value: JSON.stringify({ requestId: id, stageKey, ...extra }) },
    body: { user: { id: user }, channel: { id: 'DFICT' }, message: { ts: '1.2' }, trigger_id: 'FICTTRIGGER' }, client: h.client, logger: h.logger });
}
const messages = (h, channel) => h.events.filter(([kind, payload]) => kind === 'message' && payload.channel === channel);
const updates = (h) => h.events.filter(([kind]) => kind === 'message_update');

test('safety: the same actor at two levels must use a fresh department-stage button', async () => {
  const h = threeLevel({ departmentHeadSlackId: MANAGER }); const id = await annual(h);
  await action(h, id, MANAGER, 'direct_manager');
  assert.equal(h.requests.get(id).status, 'Pending Department Head Approval');
  await action(h, id, MANAGER, 'direct_manager');
  assert.equal(h.requests.get(id).status, 'Pending Department Head Approval');
  assert.equal(h.requests.get(id).departmentHeadApproval, undefined);
  await action(h, id, MANAGER, 'department_head');
  assert.equal(h.requests.get(id).status, 'Pending Final Acknowledgement');
  assert.equal(h.balanceWrites.length, 0);
});

test('safety: stale reject buttons and open rejection forms cannot reject a later stage', async () => {
  const h = threeLevel({ departmentHeadSlackId: MANAGER }); const id = await annual(h);
  await action(h, id, MANAGER, 'direct_manager', 'reject_leave');
  const opened = h.events.find(([kind]) => kind === 'open')[1].view;
  const metadata = JSON.parse(opened.private_metadata);
  assert.equal(metadata.stageKey, 'direct_manager');
  assert.equal(metadata.expectedStatus, 'Pending');
  await action(h, id, MANAGER, 'direct_manager');
  const before = h.events.filter(([kind]) => kind === 'open').length;
  await action(h, id, MANAGER, 'direct_manager', 'reject_leave');
  assert.equal(h.events.filter(([kind]) => kind === 'open').length, before);
  await h.handlers.reject_feedback_submit({ ack: h.ack, body: { user: { id: MANAGER } }, view: {
    private_metadata: opened.private_metadata,
    state: { values: { rejection_reason_block: { rejection_reason_input: { value: 'Fictional feedback' } } } },
  }, client: h.client, logger: h.logger });
  assert.equal(h.requests.get(id).status, 'Pending Department Head Approval');
  assert.equal(h.requests.get(id).departmentHeadApproval, undefined);
  assert.ok(messages(h, MANAGER).some(([, p]) => /earlier stage.*expired/.test(p.text)));
  assert.equal(h.balanceWrites.length, 0);
});

test('safety: a valid current department rejection remains available and does not deduct leave', async () => {
  const h = threeLevel(); const id = await annual(h); await approve(h, id);
  await action(h, id, DEPARTMENT, 'department_head', 'reject_leave');
  const opened = h.events.find(([kind]) => kind === 'open')[1].view;
  await h.handlers.reject_feedback_submit({ ack: h.ack, body: { user: { id: DEPARTMENT } }, view: {
    private_metadata: opened.private_metadata,
    state: { values: { rejection_reason_block: { rejection_reason_input: { value: 'Fictional decision' } } } },
  }, client: h.client, logger: h.logger });
  assert.equal(h.requests.get(id).status, 'Rejected');
  assert.match(h.requests.get(id).directManagerApproval, /Approved/);
  assert.match(h.requests.get(id).departmentHeadApproval, /Rejected/);
  assert.equal(h.balanceWrites.length, 0);
});

test('safety: status token mismatch never claims or advances the request', async () => {
  const h = threeLevel(); const id = await annual(h);
  await action(h, id, MANAGER, 'direct_manager', 'approve_leave', { expectedStatus: 'Pending Department Head Approval' });
  assert.equal(h.requests.get(id).status, 'Pending');
  assert.equal(h.events.filter(([kind]) => kind === 'claim').length, 0);
  assert.equal(h.balanceWrites.length, 0);
});

test('safety: unknown routes stop submission rather than silently using one approval', async () => {
  const h = threeLevel({ leaveApprovalRoute: '3-Layer' });
  await submission(h, { leaveType: 'Annual', startDate: '2026-11-15', endDate: '2026-11-16' });
  assert.equal(h.requests.size, 0);
  assert.equal(h.balanceWrites.length, 0);
  assert.ok(messages(h, 'UFICTEMP').some(([, p]) => /route needs an HR update/.test(p.text)));
});

test('safety: an incomplete approval trail cannot finalize a three-level leave', async () => {
  const h = threeLevel(); const id = await annual(h);
  h.requests.get(id).status = 'Pending Final Acknowledgement';
  await action(h, id, ACK, 'final_acknowledger', 'acknowledge_leave');
  assert.equal(h.requests.get(id).status, 'Pending Final Acknowledgement');
  assert.equal(h.balanceWrites.length, 0);
  assert.equal(messages(h, 'CFICTHR').length, 0);
});

test('safety: skipped duplicate handlers cannot release an active approval lock', async () => {
  const h = threeLevel(); const id = await annual(h);
  let release; const barrier = new Promise((resolve) => { release = resolve; });
  let entered; const reached = new Promise((resolve) => { entered = resolve; });
  const originalUpdate = h.client.chat.update;
  h.client.chat.update = async (payload) => { entered(); await barrier; return originalUpdate(payload); };
  const first = approve(h, id); await reached;
  const readsBefore = h.events.filter(([kind]) => kind === 'get_request').length;
  await approve(h, id); await approve(h, id);
  assert.equal(h.events.filter(([kind]) => kind === 'get_request').length, readsBefore);
  release(); await first;
  assert.equal(h.requests.get(id).status, 'Pending Department Head Approval');
  assert.equal(messages(h, DEPARTMENT).length, 1);
});

test('safety: long notes and approval history stay within Slack section-text limits', async () => {
  const h = threeLevel();
  await submission(h, { leaveType: 'Annual', startDate: '2026-11-15', endDate: '2026-11-16', notes: 'Confidential fictional note. '.repeat(260) });
  const first = messages(h, MANAGER)[0][1];
  assert.ok(first.blocks.filter((b) => b.text).every((b) => b.text.text.length <= 3000));
  const blocks = processedDecisionBlocks({ status: 'Pending Department Head Approval', leaveType: 'Annual', slackUserId: 'UFICTEMP', employeeName: 'Fictional Employee', startDate: '2026-11-15', endDate: '2026-11-16', totalDays: 2, managerId: MANAGER, approvalHistory: 'Fictional approval history. '.repeat(300) });
  assert.ok(blocks.length > 1);
  assert.ok(blocks.every((b) => b.text.text.length <= 3000));
  assert.ok(blocks.every((b) => b.type !== 'actions'));
});

test('receiver: actual index configuration flushes ack before blocked handoff work finishes', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../index.js'), 'utf8');
  let receiver;
  class CapturedReceiver extends ExpressReceiver { constructor(options) { super(options); receiver = this; } }
  class NoNetworkApp { constructor(options) { this.client = {}; this.options = options; } async start() {} }
  vm.runInNewContext(source, {
    require: (id) => id === 'dotenv' ? { config() {} }
      : id === '@slack/bolt' ? { App: NoNetworkApp, ExpressReceiver: CapturedReceiver }
        : new Proxy({}, { get: () => () => {} }),
    process: { env: { SLACK_SIGNING_SECRET: 'fictitious-secret-not-real', HR_CHANNEL_ID: 'CFICTHR' } },
    console: { log() {}, warn() {} },
  }, { filename: 'index.js' });
  assert.equal(receiver.processBeforeResponse, false);
  const responseEvents = [];
  const httpAck = new HTTPResponseAck({
    processBeforeResponse: receiver.processBeforeResponse,
    logger: { debug() {}, error() {} }, httpRequest: {},
    httpResponse: { writeHead: (...args) => responseEvents.push(['head', ...args]), end: (...args) => responseEvents.push(['end', ...args]) },
  });
  const h = threeLevel(); const id = await annual(h);
  let release; const barrier = new Promise((resolve) => { release = resolve; });
  let entered; const reached = new Promise((resolve) => { entered = resolve; });
  const original = h.client.chat.postMessage;
  h.client.chat.postMessage = async (payload) => { if (payload.channel === DEPARTMENT) { entered(); await barrier; } return original(payload); };
  const pending = h.handlers.approve_leave({ ack: httpAck.bind(), action: { value: JSON.stringify({ requestId: id }) }, body: { user: { id: MANAGER }, channel: { id: 'DFICT' }, message: { ts: '1.2' } }, client: h.client, logger: h.logger });
  await reached;
  assert.ok(responseEvents.some(([kind]) => kind === 'end'), 'HTTP acknowledgement ends before blocked Slack delivery completes');
  assert.equal(messages(h, DEPARTMENT).length, 0);
  release(); await pending;
  assert.equal(messages(h, DEPARTMENT).length, 1);
});

test('compatibility: an identifiable legacy department message works when its actor was also direct manager', async () => {
  const h = threeLevel({ departmentHeadSlackId: MANAGER }); const id = await annual(h);
  await action(h, id, MANAGER, 'direct_manager');
  const current = messages(h, MANAGER).find(([, p]) => p.blocks?.some((b) => b.text?.text?.includes('*Your role:* Department Head')))[1];
  await h.handlers.approve_leave({ ack: h.ack, action: { value: JSON.stringify({ requestId: id }) },
    body: { user: { id: MANAGER }, channel: { id: 'DFICT' }, message: { ...current, ts: '1.3' } }, client: h.client, logger: h.logger });
  assert.equal(h.requests.get(id).status, 'Pending Final Acknowledgement');
  assert.match(h.requests.get(id).departmentHeadApproval, /Approved/);
  assert.equal(h.balanceWrites.length, 0);
});

test('compatibility: ambiguous same-person legacy buttons warn explicitly instead of silently consuming the action', async () => {
  const h = threeLevel({ departmentHeadSlackId: MANAGER }); const id = await annual(h);
  await action(h, id, MANAGER, 'direct_manager');
  await approve(h, id);
  assert.equal(h.requests.get(id).status, 'Pending Department Head Approval');
  assert.equal(h.requests.get(id).departmentHeadApproval, undefined);
  assert.ok(messages(h, MANAGER).some(([, p]) => /older button.*does not identify its approval level/.test(p.text)));
  assert.equal(h.balanceWrites.length, 0);
});

test('compatibility: old Reject on a finished leave uses the available replacement responder and scoped log', async () => {
  const h = harness(); const id = await annual(h); await approve(h, id);
  assert.equal(h.requests.get(id).status, 'Approved');
  const error = Object.assign(new Error('Fictional failure'), { data: { error: 'cant_update_message' } });
  h.client.chat.update = async () => { throw error; };
  const replacements = [];
  await h.handlers.reject_leave({ ack: h.ack, action: { value: JSON.stringify({ requestId: id }) },
    body: { user: { id: MANAGER }, channel: { id: 'DFICT' }, message: { ts: '1.2' }, response_url: 'https://hooks.slack.com/actions/FICTITIOUS' },
    respond: async (payload) => { replacements.push(payload); return { text: 'ok' }; }, client: h.client, logger: h.logger });
  assert.equal(replacements.length, 1);
  assert.equal(replacements[0].replace_original, true);
  assert.ok(replacements[0].blocks.every((b) => b.type !== 'actions'));
  assert.ok(h.logs.some(([label, details]) => label === '[leave-message] Update failed' && details.requestId === id));
  assert.equal(h.requests.get(id).status, 'Approved');
});
