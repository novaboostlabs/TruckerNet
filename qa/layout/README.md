# Layout sweep

Checks that every screen fits every phone, in every language. It drives the real
app (web build) through every screen with Playwright, at every phone size, at
every scroll position, and measures what a person would actually see.

```bash
npm run qa:layout                       # everything: 4 languages × 27 screens × 17 phones
npm run qa:layout -- --langs es         # one language
npm run qa:layout -- --flows home,check-load --devices iphone-se,iphone-13
npm run qa:layout -- --fresh            # reload per phone instead of resizing in place
```

Report: `qa/out/<run>/report.md` (+ screenshots). Exit code 1 = something to fix.
Run it before shipping any change that touches a screen.

**What counts as a problem:** text or inputs past the screen edge; text cut by the
box it sits in; text shortened with "…"; text squashed a few letters per line; a
number too wide for its input; content past the edge of a screen that can't
scroll to it; text over text or under a button; stretched images; sideways page
scroll. Content that's below the fold of a *scrolling* screen is reachable, and
is checked at each scroll position instead of being flagged.

**Phones** (`devices.js`): every distinct iPhone screen class from Display Zoom
(320 pt) to the 16/17 Pro Max (440 pt), plus common Android sizes — each as the
usable area after the notch / Dynamic Island and home indicator.

**Screens** (`flows.js`): first launch (language, walkthrough, sign-in/up,
onboarding) and every signed-in screen and sheet, with long names, a five-figure
load and long typed values. Navigation uses the app's translation files, so it
works in every language — add new screens there.

**How it runs the app:** `index.js` starts `expo start --web` with
`EXPO_PUBLIC_QA_HARNESS=1`. Only then, and only on web, does the app use an
in-browser SQLite with a seeded driver and skip sign-in for `?qa` URLs (see
`src/qa/harness.ts`). Native and store builds never set the flag, and
`test/conventions.test.ts` fails if a build profile ever does.

**Browser-only limits:** `adjustsFontSizeToFit` (shrink-to-fit numbers) isn't
implemented in the browser, so that text is excluded from "…" checks; the
keyboard and the iPhone Text Size setting can't be simulated — check those on a
device. Chromium: Playwright's own (`npx playwright install chromium`), or set
`PLAYWRIGHT_CHROMIUM_PATH`.
