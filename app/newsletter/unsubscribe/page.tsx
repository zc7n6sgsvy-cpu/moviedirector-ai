import type { Metadata } from 'next';
import NewsletterUnsubscribeForm from '@/components/NewsletterUnsubscribeForm';
import { isDbUnavailable } from '@/lib/db-errors';
import { normalizeUnsubscribeToken, unsubscribeNewsletter } from '@/lib/newsletter';

export const metadata: Metadata = {
  title: 'Unsubscribe | MovieDirector.ai Newsletter',
  description: 'Leave the MovieDirector.ai newsletter with the same email or a private leave link.',
};

export default async function NewsletterUnsubscribePage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const params = await searchParams;
  const raw = params.token;
  const token = typeof raw === 'string' ? raw : undefined;
  let tokenResult: { ok: boolean; message: string } | null = null;

  if (token) {
    const normalized = normalizeUnsubscribeToken(token);
    if (!normalized.ok) {
      tokenResult = { ok: false, message: normalized.error };
    } else {
      try {
        await unsubscribeNewsletter({ token: normalized.token });
        tokenResult = {
          ok: true,
          message: 'If that address was on the list, it is now unsubscribed.',
        };
      } catch (err) {
        tokenResult = {
          ok: false,
          message: isDbUnavailable(err)
            ? 'Database unavailable. Could not update this subscription. Try again in a moment.'
            : 'Could not update this subscription. Try again in a moment.',
        };
      }
    }
  }

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6 sm:py-10">
      <header className="mb-8">
        <p className="marquee-kicker">The Studio For Movie Directors</p>
        <h1 className="mt-2 font-display text-4xl tracking-tight">Unsubscribe</h1>
        <p className="mt-3 max-w-2xl text-sm text-white/70">
          Enter the same email you used to subscribe, or open the private leave link shown after
          signup. No email is sent to complete this.
        </p>
      </header>
      <NewsletterUnsubscribeForm tokenResult={tokenResult} />
    </main>
  );
}
