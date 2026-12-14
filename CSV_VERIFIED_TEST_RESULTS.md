# CSV-verified correction: local validation

Release: `leave-legacy-upload-compat-2026-12-14`.

The full application passed **369 automated tests**, with zero failures, skips or cancellations. All 311 earlier tests remain. The added 58 regressions cover the audited legacy-placeholder case, using fictional records only.

## Data checks

The supplied export reproduces `LEAVE_RECORD_LAYOUT_INVALID` under the preceding decoder. With the compatibility correction, the unchanged export decodes 83 complete records and identifies exactly two inert legacy upload candidates. Direct processing of either excluded candidate's own ID remains blocked. There are no duplicate Request IDs in that export.

The export was read locally only. Its rows, names, Slack IDs, notes and document URLs are not stored as application fixtures. The original CSV and private HR recovery checklist are not in this package.

## Behavioral regressions

The new tests exercise the real storage module against an in-memory Google API adapter. Synthetic fixtures contain two original-layout legacy uploads at rows 9 and 10 and a valid shifted target at row 86.

Coverage includes strict fingerprint boundaries, normalized-ID protection for every mutation helper, preservation of physical row coordinates, exact X/Y/Z/AB/AC/AD writes, one-cell claims, duplicate-ID precedence and location-only deduplicated logs. Near-miss records still fail closed.

Real handler tests complete a single-manager route and a full Direct Manager → Department Head → Final Acknowledger route. They check that intermediate approvals leave balances unchanged, the final step updates the annual balance once, HR receives one final summary, and action buttons are removed. Concurrent and stale clicks do not repeat those side effects in the simulated cases. The incomplete legacy rows remain unchanged.

These are local simulations, not live Slack/Google transactions or proof of unrestricted cross-instance database isolation. Existing row-movement and ambiguous-write limitations remain. No real leave request, balance, Slack message or live Sheet cell was changed for testing. Use `CSV_VERIFIED_FIX_GUIDE.md` for deployment and staged recovery, not automatic backlog approval.
