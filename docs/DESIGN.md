# Downhint design system

The `.dh` wrapper scopes this design system to the landing page and development
theme preview. Keep its selectors and custom properties below `.dh`; do not
apply these styles to authentication, workspace, client, or status pages.

## Colour and surfaces

- Use flat colours only. Do not use gradients on backgrounds or buttons,
  glassmorphism, neon glow, purple, or heavy shadow stacks.
- Cards use a solid `--dh-surface-2` fill, a 1px `--dh-border`, and a 20px
  radius.
- A static, very low-opacity film-grain overlay is permitted.
- Status colours are fixed across palettes. Always pair status colour with a
  visible text label; colour alone never communicates status.
- Check text/background pairs for WCAG AA contrast when changing palette
  tokens.

## Type and icons

- Self-host Inter Variable for body copy, Fraunces Variable for display type,
  and JetBrains Mono Variable for numbers and URLs.
- Load the display font with the landing page and development preview, not
  from an external CDN.
- Headlines use sentence case, never all caps or heavy bold. Use
  `clamp(2.5rem, 5vw, 4.25rem)` with a 1.05 line height. Use no more than one
  italic accent word per headline, coloured with `--dh-accent-text`.
- Use lucide-react line icons with a 1.5px stroke.

## Copy and motion

- Do not use emoji or exclamation marks in the interface.
- Avoid these words in copy: supercharge, unlock, seamless, revolutionize,
  cutting-edge, and next-gen.
- Motion must carry meaning. Use `cubic-bezier(.22, 1, .36, 1)` or `power3.out`,
  durations from 300 to 900ms, and stagger intervals from 60 to 90ms.
- Respect `prefers-reduced-motion` by using simple fades or no motion.
  Content must remain visible if an animation does not run.

## Living water

- Keep all water effects decorative, pointer-transparent, and loaded lazily only
  from the landing route after its first paint.
- The ripple overlay uses raw WebGL and remains transparent outside active
  ripples. Use the current `--dh-accent` for its tint and keep the blend subtle
  enough that text stays readable.
- The 3D backdrop uses local geometry and generated lighting only; do not load
  remote environment maps.
- When WebGL is unavailable, use the static SVG droplet for the backdrop and no
  ripple overlay. With reduced motion, keep the static droplet, omit the
  overlay, and disable smooth scrolling.
- Other routes, including `/dev/theme`, must not import WebGL modules. The
  development water lab may use a lightweight CSS preview and dispatch the
  `ripple` event with viewport coordinates, strength, and an `accent` or `down`
  tone.

## Landing page

- Keep all landing copy and the single pricing amount in
  `frontend/src/content/landing.js`; use `BRAND.name` for product references.
- Landing sections remain transparent over the water backdrop. Solid cards use
  the scoped surface and border tokens.
- The desktop outage story is pinned and scrubbed across three viewport heights.
  At widths below 768px it becomes a normal vertical sequence; reduced-motion
  users receive the three static story beats and no ripple or smooth-scroll
  layer.
- Keep the sample status page at `/status/demo` static and read-only. Do not
  route it through the live status API.
- Feature cards may stack and tilt by no more than six degrees. The client
  status mock levels on hover, and its uptime history reveals from left to right.
- A first-visit landing preloader is session-scoped, lasts no more than 1.6
  seconds, keeps the page mounted beneath it, and reveals the page from the
  impact point. It is omitted for reduced motion and in-app navigation.
- Landing links to authentication use a click-origin circular View Transition
  when supported, with a 200ms fade fallback. Both transitions are omitted for
  reduced-motion users.
- Load the local display font with `font-display: optional`; preload only the
  Latin variable face used by the hero. Defer water and route-only JavaScript
  until the browser is idle.
