export type NewsletterIssue = {
  slug: string;
  issueNumber: number;
  title: string;
  dek: string;
  publishedAt: string;
  body: string[];
};

/**
 * Issues published on the site itself. Copy is limited to product facts
 * already recorded in AGENTS.md and PRODUCT_VISION.md.
 */
export const NEWSLETTER_ISSUES: NewsletterIssue[] = [
  {
    slug: 'the-studio-for-movie-directors',
    issueNumber: 1,
    title: 'The Studio For Movie Directors',
    dek: 'What MovieDirector.ai is for, and how a production moves from concept to a published master.',
    publishedAt: '2026-12-27',
    body: [
      'MovieDirector.ai is The Studio For Movie Directors. Shows and movies are produced, watched, sponsored, and credited.',
      'A production follows one rail: Concept & Script, Cast, Sets & Props, Episode Shots, Sponsor Breaks, then Render & Publish.',
      'Every production keeps a timestamped Authorship Trail with a deterministic SHA-256 fingerprint. Directors can export that ledger from the studio and from a published watch page.',
      'Directors can upload a Brand Watermark and stamp it onto full-episode renders, with an On/Off switch for a clean master.',
      'Master episode export starts with an opening sequence: title treatment, locked cast, and a composed instrumental theme. Directors can describe and generate custom instrumental music for opening, closing, trailer, episode, ending, music video, and commercial cues.',
      'The Native Editor at /studio/editor lets a director mark a shot or region, confirm an agent plan, and compare original versus edited before export.',
      'Character voices stay locked on the project cast across episodes. Uploaded voice samples are craft notes, not cloned voices.',
      'New studios on /studio get a guided 1-click starter show. The workspace header keeps Scenes and Full Episode / Full Movie one click apart, with Watch Videos for every clip.',
      'This issue is published on the site so it can be read here. Leave the list any time from the unsubscribe page with the same email you used to subscribe.',
    ],
  },
];

export function listNewsletterIssues(): NewsletterIssue[] {
  return [...NEWSLETTER_ISSUES].sort((a, b) => b.issueNumber - a.issueNumber);
}

export function getNewsletterIssue(slug: string): NewsletterIssue | undefined {
  return NEWSLETTER_ISSUES.find((issue) => issue.slug === slug);
}

export function publicNewsletterIssue(issue: NewsletterIssue) {
  return {
    slug: issue.slug,
    issueNumber: issue.issueNumber,
    title: issue.title,
    dek: issue.dek,
    publishedAt: issue.publishedAt,
    body: issue.body,
  };
}
