import type { MetadataRoute } from 'next';

const BASE_URL = (process.env.NEXT_PUBLIC_APP_URL || 'https://moviedirector.ai').replace(/\/$/, '');

const PUBLIC_ROUTES: Array<{ path: string; priority: number; changeFrequency: 'daily' | 'weekly' | 'monthly' }> = [
  { path: '/', priority: 1, changeFrequency: 'daily' },
  { path: '/studio', priority: 0.9, changeFrequency: 'weekly' },
  { path: '/studio/editor', priority: 0.7, changeFrequency: 'weekly' },
  { path: '/lab', priority: 0.7, changeFrequency: 'weekly' },
  { path: '/feed', priority: 0.8, changeFrequency: 'daily' },
  { path: '/commercials', priority: 0.6, changeFrequency: 'weekly' },
  { path: '/login', priority: 0.4, changeFrequency: 'monthly' },
  { path: '/signup', priority: 0.6, changeFrequency: 'monthly' },
];

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();
  return PUBLIC_ROUTES.map((route) => ({
    url: BASE_URL + route.path,
    lastModified,
    changeFrequency: route.changeFrequency,
    priority: route.priority,
  }));
}
