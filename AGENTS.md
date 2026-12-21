<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# MovieDirector.ai Rules (from PRODUCT_VISION.md)

- The product must feel like a professional director's console, not a toy.
- MovieDirector.ai is a distribution-first indie AI film & series studio: shows and movies are produced, watched, sponsored, and credited.
- Every production keeps a timestamped Authorship Trail with a deterministic SHA-256 fingerprint.
- New studios on `/studio` get a guided 1-click starter show instead of a blank slate.
- Every change must advance the coherent journey: Discover → Sign up → Create (strong defaults) → Direct (treatment/plan/refs) → Generate (Grok + consistency) → Assemble → Publish & Monetize (feed + channels).
- Default treatments and prompts are sacred — they produce cinematic results.
- Always prefer permanent asset URLs (Vercel Blob) over temporary xAI URLs.
- Keep generation costs visible and honest.
- For the API task: keep routes clean and documented in the 'api' tab.
- Onboarding for first customers is critical: a user should have a published film in <15 min on first use.
- Respect berserker mode for "no limits" projects.
- Update this file + PRODUCT_VISION.md when direction changes.
