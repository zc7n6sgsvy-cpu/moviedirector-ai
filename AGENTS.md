<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# MovieDirector.ai Rules (from PRODUCT_VISION.md)

- The product must feel like a professional director's console, not a toy.
- MovieDirector.ai is The Studio For Movie Directors: shows and movies are produced, watched, sponsored, and credited.
- Every production keeps a timestamped Authorship Trail with a deterministic SHA-256 fingerprint.
- Directors can upload a Brand Watermark and stamp it onto full-episode renders, with an On/Off switch for a clean master.
- Directing-agent interactions (First AD, Script Presets, Pro Beats, Narrative Engine) log sanitized training events that directors can opt out of, with admin JSONL unload for a later in-house agent.
- New studios on `/studio` get a guided 1-click starter show instead of a blank slate.
- `/studio` and the workspace follow one linear rail: 1. Concept & Script → 2. Cast, Sets & Props → 3. Episode Shots → 4. Sponsor Breaks → 5. Render & Publish.
- Micro drama is a selectable episode format on that same rail: vertical 9:16, 1 to 2 minute runtime, a hook in the first seconds, and a cliffhanger that carries the locked cast and voice into the next episode.
- Workspace header keeps a sticky Scenes | Full Episode / Full Movie switcher, scene-jump pills, and Watch Videos (N) so every clip is one click away.
- Native Editor at `/studio/editor` lets a director mark a shot or region, confirm an agent plan, and compare original vs edited before export.
- Master episode export starts with an opening sequence: title treatment, locked cast, and a composed instrumental theme.
- Directors can describe and generate custom instrumental music for opening, closing, trailer, episode, ending, music video, and commercial cues, then export those packages.
- Character voices stay locked on the project cast across episodes. Uploaded voice samples are craft notes, not cloned voices.
- First-film trial includes a stills grant (`TRIAL_STILLS_GRANT`, default 6) plus 15s of 1.5 Lite, deducted atomically under the daily USD cap.
- Every change must advance the coherent journey: Discover → Sign up → Create (strong defaults) → Direct (treatment/plan/refs) → Generate (Grok + consistency) → Assemble → Publish & Monetize (feed + channels).
- Default treatments and prompts are sacred — they produce cinematic results.
- Always prefer permanent asset URLs (Vercel Blob) over temporary xAI URLs.
- Keep generation costs visible and honest.
- For the API task: keep routes clean and documented in the 'api' tab.
- Onboarding for first customers is critical: a user should have a published film in <15 min on first use.
- Respect berserker mode for "no limits" projects.
- Update this file + PRODUCT_VISION.md when direction changes.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
