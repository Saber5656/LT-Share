# LT Share

Share each lightning talk to X in a few taps while you keep listening.

LT Share is a mobile web app for attendees of developer lightning-talk events. Set the event hashtags once, record or choose a photo or video of the talk, review the generated post, and hand the media and text to X. Device export is optional. The hashtags carry over to the next talk.

> **Status:** Standalone mobile web app on owner-private OpenAI Sites. The source uses **page-only drafts and optional Cloudflare Workers AI summaries**. A release is required to update the hosted app. Deployment and real-inference status are recorded in [verification](docs/verification.md). No ChatGPT subscription or end-user API key is needed for this path. Camera and photo-library saving still require physical-phone verification. The October 20 iPhone X hand-off was confirmed by user report; broad device coverage and posting completion remain unverified.

The following images are the original design mockups.

<p>
  <img src="docs/design/screenshots/01-composer-hero.png" width="240" alt="Composer screen with hashtags, recorded photo, post text and the post check button">
  <img src="docs/design/screenshots/05-handoff-sheet.png" width="240" alt="Post check sheet before opening X">
  <img src="docs/design/screenshots/12-history.png" width="240" alt="Saved drafts list">
</p>

## Repository layout

| Path | Contents |
| --- | --- |
| [`app/`](app/) | The web app (Vite + React + TypeScript, browser UI for OpenAI Sites). See [`app/README.md`](app/README.md). |
| [`docs/requirements.md`](docs/requirements.md) | Requirements definition LT-SRS-001 v1.0 (Japanese) |
| [`docs/verification.md`](docs/verification.md) | Feasibility checks G-01 to G-03 and the current deployment status (Japanese) |
| [`docs/DESIGN.md`](docs/DESIGN.md) | Screen design record (Japanese) |
| [`docs/design/`](docs/design/) | Design concepts and screenshots of the mock |
| [`mock/`](mock/) | Clickable screen mock used as the approved visual reference |

## Run the app

Requires Node.js 22.18 or later.

```bash
cd app
npm ci
npm run dev
```

Checks: `npm run typecheck`, `npm run test:unit`, `npm run build`, and `LT_E2E_PORT=4391 npm run test:e2e` (Playwright).

## How it is built

- The current page holds the post, tags, developer switch, drafts and original files in memory. Reloading or losing the page clears them. The app remembers two preferences, the welcome screen and automatic summaries. The draft list has a separate action for removing old browser data.
- The Sites Worker sends one reduced image or video contact sheet through an authenticated bridge to Cloudflare Workers AI. Automatic summaries can be turned off. Verify Workers Free on the serving account before enabling inference. Once the quota is exhausted, manual composition and sharing still work.
- Saving to the phone's photo library goes through the share sheet or a download. The app does not require a photo-library confirmation before continuing to prepare or archive a post.
- Posting always happens in X by the user. The app opens X with the composed text; photos and videos are attached through the share sheet or from the photo library.
