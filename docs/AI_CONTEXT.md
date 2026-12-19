# Downhint: context for any AI working on this repo

## What the product is
Downhint (domain downhint.live) is an uptime and API monitoring service for freelancers and small agencies. A user creates a workspace, adds clients, and adds monitors for each client. Monitors check a website or API on a schedule: HTTP status, a keyword in the page, a field in a JSON response, response time, and SSL certificate expiry. When a check fails, Downhint opens an incident and sends alerts by email, Telegram, Slack or a signed webhook. Every failure alert carries a plain-English hint: what happened, the likely cause, and what to check first. Each client can have a public status page (/status/:slug) with 90 days of history. A monthly uptime report is emailed to each client. Maintenance windows pause alerts. There is one paid plan; its price lives in a PRICING constant (INR 499 per month). Never invent other numbers.
The name was changed from pulseWatch to Downhint. The tagline is "Know when it's down." The wordmark is "down" in ink plus "hint" in italic accent, set in Fraunces.

## Repo
frontend/ is a React + Vite app. backend/ is a Node.js API. Do not touch backend/ or any API contract, route path, auth logic or data hook. All work is presentation and copy only.

## Current state of the redesign
The landing page (route "/") has been redesigned and approved. Do not change it. The pages still to redesign are every page except the landing page. They must match the landing page's look.
The source of truth for exact values is the code: frontend/src/styles/dh-theme.css (design tokens, scoped under the .dh class and a data-dh-palette attribute), the landing page components, and docs/DESIGN.md. If this document and the code disagree about a VALUE (a hex code, a size), the code wins. If they disagree about a RULE, this document wins.

## Look and feel
Calm, editorial and warm, not a neon dashboard. Palette "ocean": ink #031211, page surface (ivory) #E8E4D3, card surface #F4F1E6, border #D9D4BF, accent #00AEBB, accent text #00717A, text on accent #031211. Status colours are fixed and never change with the palette: up #0FA67A, degraded #D99A1F, down #E4572E. Fonts: Fraunces for headings (sentence case, at most ONE italic accent word per heading, coloured with the accent text colour), Inter for body text, JetBrains Mono for URLs, numbers, status codes and times. Cards are solid, with a 1px border and 20px radius. Primary buttons are ink with ivory text. The accent colour is used sparingly for emphasis, never for large fills except where a prompt says so. Spacing follows a 4/8 px scale.

## Hard rules, learned from earlier mistakes. Follow every one.
1. Build ONLY what the prompt says. Do not add any element, object, shape, section, label, badge, icon, animation, effect, route, dependency, setting or copy that the prompt does not write. If something is unclear or seems missing, leave it out and write the question in docs/OPEN_QUESTIONS.md. Never invent a solution on your own.
2. No decorative objects: no 3D, spheres, droplets, atoms, planets, illustrations, stock art, mascots or patterns. The product is about websites and APIs, not water. No water or pond wording anywhere.
3. No "how it works" page, section, nav item or button anywhere.
4. No badges, pills, eyebrow tags, "new", "live" or "beta" labels, and no timestamps used as decoration. The only badges allowed are real status badges (Up, Degraded, Down) and counts that come from real data.
5. No filler text. Every label, sentence and empty state must describe a real feature or real data. Do not invent numbers, customers, testimonials or features. If a value is not available from the existing data hooks, leave it out; do not change the API to get it.
6. No emoji anywhere (UI, copy, alt text, comments, commit messages). Icons are lucide-react line icons, 1.5px stroke.
7. No gradients, glassmorphism, neon glow, purple, heavy shadows, backdrop-filter or filter: blur.
8. Performance: no scroll-hijacking or smooth-scroll libraries, no pinned or scrubbed scroll animations, no WebGL anywhere except what the landing page already has. Animate only transform and opacity, 150 to 250 ms, easing cubic-bezier(.22,1,.36,1). No React state updates inside scroll or pointer handlers. App pages must feel instant.
9. Accessibility: status is never shown by colour alone (always a text label); WCAG AA contrast; a visible focus ring in the accent text colour; full keyboard use; labels always visible (no placeholder-only fields); errors and toasts announced with aria-live; respect prefers-reduced-motion.
10. Copy voice: plain, calm, specific, short sentences, sentence case, no exclamation marks. Banned words: supercharge, unlock, seamless, revolutionize, cutting-edge, next-gen, solutions, platform, ecosystem, journey.
11. Tests first (TDD). All existing tests must keep passing. Add tests for new behaviour. Do not weaken or delete existing tests.
12. Work only on the branch named in the prompt. Do not commit to main.
13. New and redesigned pages are wrapped in the .dh class and use only the --dh- tokens. Do not hard-code colours or fonts in components.
14. Before you finish any task, write docs/SPEC_COMPLIANCE.md with (a) a table "Item in prompt" and "Where implemented", and (b) a list "Things in the code that were not requested", which must be empty. If it is not empty, remove those things.

## Motion allowed in the app
Content fades up once on page load (200 ms, 8 px). Cards lift 2 px on hover. A status badge dot changes colour with a 150 ms transition. Nothing loops. Nothing else.
