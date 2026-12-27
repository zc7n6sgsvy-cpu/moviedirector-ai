import type { Metadata } from 'next';
import Link from 'next/link';
import NewsletterSignupForm from '@/components/NewsletterSignupForm';
import { listNewsletterIssues } from '@/lib/newsletter-issues';

export const metadata: Metadata = {
  title: 'Newsletter | MovieDirector.ai',
  description:
    'The Studio For Movie Directors. Subscribe on the site and read issues published here.',
};

export default function NewsletterPage() {
  const issues = listNewsletterIssues();

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6 sm:py-10">
      <header className="mb-8">
        <p className="marquee-kicker">The Studio For Movie Directors</p>
        <h1 className="mt-2 font-display text-4xl tracking-tight sm:text-5xl">Newsletter</h1>
        <p className="mt-3 max-w-2xl text-sm text-white/70">
          Subscribe with an email. The address is stored on MovieDirector.ai. Issues are published on
          this page so they can be read here.
        </p>
      </header>

      <NewsletterSignupForm />

      <section className="mt-10" aria-labelledby="newsletter-issues">
        <h2 id="newsletter-issues" className="font-display text-2xl tracking-tight">
          Issues
        </h2>
        {issues.length === 0 ? (
          <div className="empty-stage mt-4 rounded-3xl p-6 text-sm text-white/65">
            No issues have been published on the site yet. Subscribe to keep your address on the list
            for later issues.
          </div>
        ) : (
          <ul className="mt-4 space-y-4">
            {issues.map((issue) => (
              <li key={issue.slug}>
                <Link href={`/newsletter/${issue.slug}`} className="director-card block rounded-3xl p-5">
                  <div className="text-[10px] uppercase tracking-[0.22em] text-[var(--gold)]">
                    Issue {String(issue.issueNumber).padStart(2, '0')} · {issue.publishedAt}
                  </div>
                  <h3 className="mt-2 font-display text-2xl tracking-tight">{issue.title}</h3>
                  <p className="mt-2 text-sm text-white/65">{issue.dek}</p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="mt-8 text-xs text-white/45">
        Already subscribed?{' '}
        <Link href="/newsletter/unsubscribe" className="text-[var(--gold)] underline-offset-2 hover:underline">
          Unsubscribe
        </Link>
      </p>
    </main>
  );
}
