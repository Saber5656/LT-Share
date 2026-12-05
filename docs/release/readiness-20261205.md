# LT Share release readiness — December 5, 2026

## Assessment

The release audit started at **70/100** and the tested candidate is **84/100**. These are the lead’s engineering judgments against the rubric below, not measured user-satisfaction scores. “200 points” is treated as an ambition to exceed expectations, not a score or a claim that untested behavior works. The candidate remains owner-private for the 22:00 JST phone session.

| Area | Before | Candidate | Evidence and remaining gap |
| --- | ---: | ---: | --- |
| Event-to-X workflow | 20/25 | 21/25 | Consecutive posts, last-line hashtags, retained toggle, original-file sharing and history recovery have automated coverage. Fresh physical-camera/video/X receipt checks remain. |
| AI usefulness and recovery | 12/25 | 16/25 | Specific unreadable/auth/timeout/network guidance; intentional cancellation is neutral and restartable from history. Dynamic length contract is staged; live quality and latency were not re-benchmarked. |
| Reliability and data retention | 15/20 | 18/20 | 81 browser cases pass, with focused cancellation/restart repair verified afterward. Originals and manual edits survive covered failures. Physical iOS storage/lifecycle coverage remains limited. |
| Release operations and maintainability | 9/15 | 14/15 | Reproducible build, unit/server/browser suites, GitHub checks added, dependency patching and eight corrected documentation discrepancies. Exact remote CI/deployment results belong in delivery evidence. |
| Security and privacy boundaries | 14/15 | 15/15 | Secrets remain server-side, owner-private audience retained, bounded inputs/outputs, no paid fallback or new data recipient; audit reported zero known dependency advisories. This is not a penetration-test certification. |
| **Total** | **70/100** | **84/100** | Public launch and all-device readiness are not asserted. |

## Changes in this candidate

- Give each summary a 20–100-character allowance based on the remaining X post space, reserving hashtags and the optional developer label. Reject malformed responses instead of silently clipping text or removing tags. The model-side change requires the pending Cloudflare deployment.
- Keep Sites compatible with the old upstream during the staged deployment. The old response is explicitly identified, and final X length validation remains in force.
- Explain the action appropriate to unreadable media, expired sign-in, timeouts, network failures and unavailable AI. Keep captured media and manual text.
- Treat user cancellation neutrally in both composer and saved drafts; allow an explicit restart from the saved draft.
- Preserve programming-language names such as C# while rejecting standalone hashtags/mentions from model output.
- Patch Vite and Wrangler, removing the five reported development-tool dependency advisories. Add automated checks for future changes.
- Correct stale implementation documentation; see the complete [mismatch register](../documentation-mismatches-20261205.md).

## Verified locally

- TypeScript check passed.
- 163 unit tests and 36 server tests passed.
- Full 81-case browser suite passed using isolated Chrome at a 390px mobile viewport. The final history-restart repair passed both release-journey tests.
- Worker build and Cloudflare deployment dry-run passed. A dry-run is not a deployed service.
- Dependency audit reported zero advisories after the tooling updates.
- Separate read-only review found a history-cancellation presentation defect; it was repaired. Targeted re-review of that repair, staged protocol and CI found no actionable findings.
- Four rendered mobile screenshots inspected. The automated summary responses and permission streams are test fixtures. The screenshots are layout evidence, not evidence of model accuracy. Interactive CUA browser access was unavailable.

## Remaining release evidence

1. **Cloudflare authentication and upstream publication.** The owner chose to do sign-in later. The new model-side length contract is not active yet. Existing AI remains the compatibility target.
2. **Current-phone camera and X receipt.** The owner previously reported photo plus text arriving in X; exact versions and new-camera/video behavior remain unverified. Run the [22:00 test plan](test-plan-20261205.md).
3. **Representative AI quality evaluation.** Compare clear, title-only, unreadable and multi-scene examples before promising a quality/latency target or changing vendors.

Automatic Photos-library saving is still not implemented by this web app; optional device export and browser-local persistence are distinct. Video summaries inspect sampled images and do not transcribe audio. These are explicit product limits, not hidden successful tests. No UI has been added for pruning saved-draft history; browser storage capacity remains a follow-up consideration.

## Architecture decision

Retain one server-side Qwen inference behind the authenticated Sites endpoint. Avoid phone model downloads, an agent framework, parallel vendors and hidden paid retries. Gemini is a worthwhile evaluation for spoken-video understanding, but no verified free-tier project or credentials are configured and no head-to-head benchmark was performed. See [provider comparison and evaluation criteria](ai-design-20261205.md).
