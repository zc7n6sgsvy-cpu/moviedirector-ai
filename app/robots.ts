import type { MetadataRoute } from 'next';

const BASE_URL = (process.env.NEXT_PUBLIC_APP_URL || 'https://moviedirector.ai').replace(/\/$/, '');

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/api/', '/inbox'],
      },
    ],
    sitemap: BASE_URL + '/sitemap.xml',
    host: BASE_URL,
  };
}
