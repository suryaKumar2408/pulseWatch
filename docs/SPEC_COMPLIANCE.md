# Specification compliance

| Item in prompt | Where implemented |
| --- | --- |
| Remove the 3D scene, store, tests, and graphics fallback | Removed the scene, canvas, store, fallback, and related tests from `frontend/src/components/water/`; the landing route no longer imports them in `frontend/src/pages/LandingPage.jsx`. |
| Remove the landing preloader and its graphic | Removed `LandingPreloader` and its session helper/tests; removed its markup and styles from `frontend/src/pages/LandingPage.jsx` and `frontend/src/pages/LandingPage.css`. |
| Keep only the existing monitor card in the hero visual | `Hero` in `frontend/src/pages/LandingPage.jsx`; asserted in `frontend/src/pages/LandingPage.test.jsx`. |
| Preserve story cards, names, headings, and incident text while disconnecting scene state | `Story` in `frontend/src/pages/LandingPage.jsx`; IntersectionObserver updates `data-step`; story text is asserted in `frontend/src/pages/LandingPage.test.jsx`. |
| Remove Three.js, React Three Fiber/Drei, Lenis, and unused GSAP dependencies | `frontend/package.json` and `frontend/package-lock.json`. |
| Keep the ripple overlay appearance while applying the requested performance changes | `RippleOverlay.jsx` and `water.css` in `frontend/src/components/water/`. |
| Record baseline performance causes and applied fixes | `docs/PERF_FINDINGS.md`. |
| Add the requested 1440 × 900 Playwright scroll test and report its measured results | `scripts/perf-scroll.mjs` and `docs/PERFORMANCE_UI.md`. |
| Verify source constraints and preserve story content | `frontend/src/pages/landingRequirements.test.js` and `frontend/src/pages/LandingPage.test.jsx`. |

## Things in the code that were not requested

## Shell and Clients list redesign

| Item in prompt | Where implemented |
| --- | --- |
| Work only on `feat/redesign-app`, preserving the existing working tree | Branch created with `git checkout -b feat/redesign-app`; no commits made. |
| Logged-in app wrapped in `.dh` using existing `--dh-` tokens and fonts | `frontend/src/components/Layout.jsx` renders `.dh dh-app` with `data-dh-palette="ocean"` and imports `../styles/dh-theme.css` and `../styles/dh-fonts.css`; asserted in `frontend/src/components/dh/shellStyles.test.js`. |
| Desktop fixed left navigation, 240px, page surface, right border, `Wordmark`, exact current nav labels/order/routes, 1.5px lucide icons, 40px hit areas, active ink on card surface with 3px accent bar, user menu with existing actions at the bottom | `frontend/src/components/Sidebar.jsx` and `.dh-app-sidebar` / `.dh-app-nav-link` in `frontend/src/components/dh/appShell.css`; nav snapshot, `aria-current="page"`, and sign out asserted in `frontend/src/components/Layout.test.jsx`. Previous section labels and the engine/version footer box were not carried over. |
| Mobile top bar with `Wordmark` and menu button, navigation in a left drawer, focus trapped, closes on Escape | `frontend/src/components/Layout.jsx` top bar and `frontend/src/components/Sidebar.jsx` drawer focus trap; asserted in `frontend/src/components/Layout.test.jsx` and verified in a browser (focus lands on Close navigation, Escape closes). |
| Main content max-width 1120px, 32px padding, 16px on mobile, page title in Fraunces | `.dh-app-content` in `frontend/src/components/dh/appShell.css`; Clients title in Fraunces via `.dh-clients-title` in `frontend/src/pages/Clients.css`. Other pages keep their existing title styles. |
| Toasts restyled only, existing mechanism | Logic unchanged in `frontend/src/components/ui/ToastContainer.jsx`; card surface, border, status icon plus text, bottom right, `aria-live` region in `frontend/src/components/dh/appShell.css`; asserted in `frontend/src/components/ui/ToastContainer.test.jsx`. |
| Shared `LoadingBlock`, `EmptyState`, and `ErrorState`, used on the Clients list | `frontend/src/components/dh/states.jsx` and `states.css` (border-colour blocks, 1.2s opacity pulse, disabled for reduced motion); asserted in `frontend/src/components/dh/states.test.jsx`. |
| Clients title and one summary line from real data only, singular/plural, omitted when counts unavailable | `ClientList` in `frontend/src/pages/Clients.jsx`; asserted in `frontend/src/pages/Clients.test.jsx`. |
| Primary `Add client` button top right using the existing action | `DhButton` bound to the existing `onAddClient` dialog flow in `ClientList`. |
| Summary row of up to four JetBrains Mono figures with plain labels under them, no icons or badges, unavailable figures omitted | `.dh-clients-figures` in `frontend/src/pages/Clients.css`. The list endpoint returns no monitor total, so the row shows Clients, Clients down, and Open incidents only. |
| Client cards in a 3/2/1 column grid, name in Fraunces, `StatusBadge` text label ordered Down then Degraded then Up, whole card linking to detail, alphabetical within a status | `.dh-clients-grid` / `.dh-client-card` in `frontend/src/pages/Clients.css` and `ClientList` in `frontend/src/pages/Clients.jsx`; ordering asserted in `frontend/src/pages/Clients.test.jsx`. Monitor count and last-check time are omitted because the endpoint does not return them; the card shows them when `monitorCount`, `monitors`, or `lastCheckedAt` is present. Unknown status is badged `Unknown` and ordered between Degraded and Up. |
| Card hover lift of 2px with accent-text border, visible focus ring | `.dh-client-card:hover` and `:focus-visible` in `frontend/src/pages/Clients.css`; asserted in `frontend/src/components/dh/shellStyles.test.js`. |
| Exact empty and error copy, `Try again` re-running the existing fetch | `EmptyState` / `ErrorState` copy in `ClientList`; asserted in `frontend/src/pages/Clients.test.jsx`, including a refetch call count. |
| Content fade up once on load, 200ms, 8px; badge dot colour transition 150ms; reduced motion disables skeleton pulse and fade | `frontend/src/pages/Clients.css` and `frontend/src/components/dh/states.css`; asserted in `frontend/src/components/dh/shellStyles.test.js`. |
| Tests first for navigation equality, `aria-current`, drawer focus trap and Escape, summary singular/plural/omitted, card order, badge text labels, empty/error states and refetch, no non-status badges, no emoji, reduced motion, existing tests passing | `frontend/src/components/Layout.test.jsx`, `frontend/src/components/dh/states.test.jsx`, `frontend/src/components/dh/shellStyles.test.js`, `frontend/src/components/ui/ToastContainer.test.jsx`, and updated/new cases in `frontend/src/pages/Clients.test.jsx`. Full suite: 27 files, 106 tests passed. Lint shows only the pre-existing `Login.jsx` unused-variable warning. `npm run build` passes. |
| Acceptance at 1440px and 375px, other pages still work in the new shell, no API or routing change, no WebGL in the shell | Verified in a browser with mocked API responses: 240px sidebar, content 1120px with 32px padding (16px at 375px), 3-column grid becoming 1 column, no horizontal overflow, zero canvas elements, and `/incidents`, `/settings`, and `/monitors` rendering inside the shell with no page errors. `frontend/src/App.jsx`, `frontend/src/lib/api.js`, auth code, hooks, and all backend files were not modified by this task. |
| Previous shell elements not named in the specification (topbar subtitle, email pill, avatar, `FeedbackButton`, `OnboardingChecklist`) | Not carried into the new shell; the components and their tests are unchanged. Flagged in `docs/OPEN_QUESTIONS.md`. |

## Things in the code that were not requested

