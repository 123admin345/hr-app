require('dotenv').config();
const { App, ExpressReceiver } = require('@slack/bolt');
const APP_RELEASE = 'leave-legacy-upload-compat-2026-12-14';

const { registerLeaveHandlers } = require('./src/handlers/leaveHandler');
const { registerAdminHandlers } = require('./src/handlers/adminHandler');
const { registerSalaryRaiseHandlers } = require('./src/handlers/salaryRaiseHandler');
const { registerPerformanceReviewHandlers, processPerformanceReviewDeadlines } = require('./src/handlers/performanceReviewHandler');
const { registerVisaRequestHandlers } = require('./src/handlers/visaRequestHandler');
const { registerNewHireHandlers } = require('./src/handlers/newHireHandler');
const { registerAnnualReviewExportHandlers } = require('./src/handlers/annualReviewExportHandler');
const { registerScheduledJobs, registerReminderActions } = require('./src/schedulers/jobs');

// ─── Initialize Bolt App and public health endpoint ─────────────────────────
// The health route must use the same Render port as Slack. The previous
// separate port could not be reached through the live Render URL.
const receiver = new ExpressReceiver({
  signingSecret: process.env.SLACK_SIGNING_SECRET,
  // This is a long-running Render service, not a serverless function. Flush
  // ack() immediately; Google Sheets and Slack delivery continue afterwards.
  processBeforeResponse: false,
});
receiver.router.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok', service: 'slack-hr-app', release: APP_RELEASE, timestamp: new Date().toISOString() });
});

const app = new App({
  token: process.env.SLACK_BOT_TOKEN,
  receiver,
  socketMode: false,
  processBeforeResponse: false,
});

// ─── Register all handlers ─────────────────────────────────────────────────
registerLeaveHandlers(app);
registerAdminHandlers(app);
registerSalaryRaiseHandlers(app);
registerPerformanceReviewHandlers(app);
registerVisaRequestHandlers(app);
registerNewHireHandlers(app);
registerAnnualReviewExportHandlers(app);
registerReminderActions(app);

// ─── Register scheduled jobs ───────────────────────────────────────────────
registerScheduledJobs(app);

// ─── Start the Bolt app ────────────────────────────────────────────────────
(async () => {
  await app.start(process.env.PORT || 3000);
  console.log(`[leave-notification] Release: ${APP_RELEASE}`);
  const hrDestination = (process.env.HR_CHANNEL_ID || '').trim();
  if (hrDestination) {
    console.log(`[leave-notification] HR destination configured: ${hrDestination}. Delivery permissions are checked when a notification is sent.`);
  } else {
    console.warn('[leave-notification] HR_CHANNEL_ID_MISSING: approved leave cannot be announced to HR until HR_CHANNEL_ID is set in Render.');
  }
  // Render's free service can sleep through node-cron times. On every service
  // start, catch up any overdue performance-review discussion or deadline
  // transitions before logging that the app is ready.
  await processPerformanceReviewDeadlines(app.client);
  console.log('⚡️ Slack HR App is running!');
  console.log('💚 Health endpoint: /health');
  console.log('📋 Registered commands: /request-leave, /cancel-leave, /my-balance, /hr-balance, /request-raise, /start-performance-review, /request-exit-reentry-visa, /request-new-hire, /download-annual-review');
  console.log('🕐 Scheduled jobs: leave and holiday notifications, monthly reports, contract renewal reviews, and semi-annual performance reviews');
})();
