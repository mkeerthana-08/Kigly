# Client-side, accessibility and UX engineering

Read when the deliverable has a UI (web, mobile, desktop) or an end-user-facing flow. Contents: 1 Quality bar, 2 Web performance, 3 Accessibility, 4 Internationalization, 5 State and data fetching, 6 Mobile and offline, 7 Testing the UI, 8 Privacy and consent.

## 1. Quality bar
A UI is correct when it works for real users on real devices and networks: slow phones, flaky connections, small and large screens, keyboards, screen readers, other languages and time zones. Define the support matrix (browsers/OS versions/devices/viewports) and test against it like any other portability matrix.

## 2. Web performance
Budget in terms users feel: Core Web Vitals at the 75th percentile of real users (LCP, INP, CLS; check current thresholds on web.dev). Measure with field data (RUM) and lab tools (Lighthouse, WebPageTest, DevTools profiler). Wins in order: ship less JavaScript (code split, remove unused dependencies, defer third-party scripts), optimize images and fonts (modern formats, responsive sizes, preload critical, `font-display`), cache with immutable hashed assets and a CDN, render critical content server-side or statically, avoid layout shift (reserve space), avoid long main-thread tasks (chunk, workers), virtualize long lists. Set bundle-size and metric budgets in CI.

## 3. Accessibility (WCAG 2.2 AA as the default target)
Semantic HTML first (buttons are `<button>`, links are `<a>`, real headings, labels tied to inputs), keyboard operability with visible focus and logical order, no keyboard traps, sufficient color contrast and not color alone, text alternatives, accessible names/roles/states (ARIA only where native semantics cannot do it), error messages announced and associated with fields, respect `prefers-reduced-motion` and zoom/reflow to 400%, touch targets large enough. Verify with automated checks (axe) **and** manual keyboard and screen-reader passes; automated tools catch only a fraction of issues.

## 4. Internationalization
No string concatenation for messages (use ICU MessageFormat/plural rules); externalize all text; locale-aware dates, numbers, currency and sorting via `Intl`/platform APIs; store UTC and format at the edge; support right-to-left layouts with logical CSS properties; allow text expansion (30-50%); do not assume names have first/last parts or addresses have fixed shapes; test with pseudo-localization.

## 5. State and data fetching
Server state and UI state are different: use a data-fetching/cache library for the former (stale-while-revalidate, dedupe, retries with backoff, cancellation); keep UI state local and minimal; derive instead of duplicating; make illegal states unrepresentable (state machines/discriminated unions); handle loading, empty, error, partial and offline states explicitly; optimistic updates with rollback; idempotent mutations; debounce and cancel stale requests.

## 6. Mobile and offline
Design for intermittent connectivity: local-first writes with a sync queue, conflict resolution policy, resumable uploads, backoff. Respect battery, memory and background limits; handle lifecycle (suspend/kill/restore) and permission denial gracefully; staged rollouts and kill switches through remote config because app-store releases are slow and cannot be instantly rolled back; support the oldest OS version you declare; test on low-end physical devices.

## 7. Testing the UI
Component tests for logic and states; accessibility checks in CI; a few end-to-end tests of critical journeys (Playwright/Cypress) with deterministic data and no sleeps; visual regression on stable components; real-device and slow-network runs before launch; error and performance monitoring in production (with source maps and release tagging) and a feedback path.

## 8. Privacy and consent
Collect the minimum; get consent where required before non-essential cookies/trackers; do not log personal data client-side; honor deletion/export; keep secrets out of client bundles (anything shipped to a browser is public); apply a content security policy, `SameSite`/`HttpOnly`/`Secure` cookies, and escape/sanitize all rendered untrusted content.
