import { NextResponse } from 'next/server';
import { listNewsletterIssues, publicNewsletterIssue } from '@/lib/newsletter-issues';

/**
 * Public newsletter catalog. Returns published issues only.
 * Subscriber emails are never listed here or on any other public route.
 */
export async function GET() {
  return NextResponse.json({
    issues: listNewsletterIssues().map(publicNewsletterIssue),
  });
}
