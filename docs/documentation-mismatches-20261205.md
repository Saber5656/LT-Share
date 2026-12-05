# Documentation mismatches — 2026-12-05

Read-only release-audit evidence for commit `c902f43c090dc93bbbf02bc8babd0e48ce02064e`. Code and tests were treated as authoritative for implementation descriptions. The documentation audit itself changed only documentation; source, tests and deployment changes are recorded separately in the release work.

## Confirmed mismatches and disposition

| Documentation claim | Evidence in implementation/tests | Disposition |
| --- | --- | --- |
| Root README said a save is marked only after user confirmation; app README described a confirmation prompt, a save-confirmation gate and confirmation after an unsettled share. | `app/src/lib/draft.ts:223-230` makes device-save status non-blocking; `app/tests/e2e/app.spec.ts:363-376` advances with an unexported photo; `app/src/components/media.tsx:82-96` says confirmation never gates progression. | Corrected both READMEs to describe optional export and hand-off/failure state without a confirmation gate; an unsettled share becomes retryable. Legacy status fields remain in source for old drafts. |
| App README said capture used hidden file inputs with `capture="environment"`. | `app/src/components/CameraCapture.tsx:47-60` calls `navigator.mediaDevices.getUserMedia`; `:103-129` uses `MediaRecorder`; `:137-153` provides live camera controls and a library option. | Corrected app README. |
| App README said the developer toggle resets for the next post. | `app/src/lib/draft.ts:289-298` copies `includeDeveloper` into the next draft; `app/tests/e2e/app.spec.ts:190-220` verifies the setting persists across reload/current-draft restoration. | Corrected app README to say it carries forward and restores. |
| App README said next requires confirmed saved media and carries only hashtags. | `app/src/lib/draft.ts:221-230` blocks only empty drafts; `app/src/lib/draft.ts:289-298` carries the developer setting; `app/tests/e2e/app.spec.ts:363-376` accepts an unexported photo. | Corrected app README. Capture-in-progress and failed browser writes remain real blockers. |
| App README said video AI uses the first frame. | `app/src/lib/summaryImage.ts:8-14,72-113` samples 3–12 times over the playable duration and creates a contact sheet; `app/tests/unit/videoSummary.test.ts:8-20` verifies start/middle/end and long-video sampling. | Corrected app README. |
| App README described persistent browser storage warnings as normal failure handling. | `app/src/components/chrome.tsx:95-100` limits the persistent banner to the read-only multi-tab restriction; `app/tests/e2e/app.spec.ts:542-553,660-706` verifies no persistent warning for unavailable/failed storage while in-memory work and recovery continue. | Corrected app README to describe non-persistent handling. The startup timeout/reload notice remains documented separately because it is implemented. |
| App README described replaced media as deleted after the new draft stopped referencing it. | `app/src/lib/draft.ts:242-251` archives the prior media variant in history; `app/tests/e2e/app.spec.ts:440-452` verifies replacement keeps both blobs. `app/src/lib/persistence.ts:100-118,196-208` deletes only unreferenced orphaned blobs. | Corrected app README to distinguish archival/reference retention from orphan cleanup. |
| App README said X launch/posting remained wholly unverified. | `docs/verification.md:162-174` records the October 20 user report that both photo and text appeared in X's confirmation screen, while explicitly distinguishing that report from app-verifiable receipt/post completion; `app/src/lib/xIntent.ts:9-11` and `app/src/screens/History.tsx:94` retain the non-receipt behavior. | Corrected app/root READMEs to include the user-reported iPhone result without claiming broad compatibility or posting completion. Historical verification wording was not changed. |

## Release-readiness assessment

Score: **7/10 for documented implementation readiness; not release-complete for broad physical-device coverage.**

The source and automated evidence cover the main persistence, camera, media replacement, video sampling, AI hand-off, and X-share failure paths. The remaining release risks are chiefly environment-dependent: iPhone/Android camera and share-sheet behavior, photo-library save behavior, video playback from stored blobs on iOS Safari, exact OS/browser/X versions, and production deployment/real-inference verification. The October 20 iPhone X result is useful evidence for one reported path, not a cross-device guarantee.

Recommended improvements before broad release: repeat physical-device checks on current iPhone Safari and Android Chrome (including the X in-app browser), record exact versions and results, verify the production Site/Worker path with the current AI configuration, and keep the user-reported X result clearly separated from app-observed receipts.

## Limits

- This audit did not run tests, start the app, deploy, inspect a physical device, or perform browser QA, per request.
- No Git commit, push, or other repository operation was performed.
- Only `README.md`, `app/README.md`, and this report were edited.
