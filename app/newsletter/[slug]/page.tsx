import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getNewsletterIssue, listNewsletterIssues } from '@/lib/newsletter-issues';

type IssuePageProps = {
  params: Promise<{ slug: string }>;
};

export function generateStaticParams() {
  return listNewsletterIssues().map((issue) => ({ slug: issue.slug }));
}

export async function generateMetadata({ params }: IssuePageProps): Promise<Metadata> {
  const { slug } = await params;
  const issue = getNewsletterIssue(slug);
  if (!issue) {
    return { title: 'Newsletter | MovieDirector.ai' };
  }
  return {
    title: `${issue.title} | MovieDirector.ai Newsletter`,
    description: issue.dek,
  };
}

export default async function NewsletterIssuePage({ params }: IssuePageProps) {
  const { slug } = await params;
  const issue = getNewsletterIssue(slug);
  if (!issue) notFound();

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6 sm:py-10">
      <p className="marquee-kicker">The Studio For Movie Directors</p>
      <p className="mt-4 text-[10px] uppercase tracking-[0.22em] text-[var(--gold)]">
        Issue {String(issue.issueNumber).padStart(2, '0')} · {issue.publishedAt}
      </p>
      <h1 className="mt-2 font-display text-4xl tracking-tight sm:text-5xl">{issue.title}</h1>
      <p className="mt-3 text-sm text-white/70">{issue.dek}</p>
      <article className="mt-8 space-y-4 text-sm leading-7 text-white/80">
        {issue.body.map((paragraph) => (
          <p key={paragraph}>{paragraph}</p>
        ))}
      </article>
      <p className="mt-10 text-xs text-white/45">
        <Link href="/newsletter" className="text-[var(--gold)] underline-offset-2 hover:underline">
          All issues
        </Link>
        {' · '}
        <Link href="/newsletter/unsubscribe" className="text-[var(--gold)] underline-offset-2 hover:underline">
          Unsubscribe
        </Link>
      </p>
    </main>
  );
}
