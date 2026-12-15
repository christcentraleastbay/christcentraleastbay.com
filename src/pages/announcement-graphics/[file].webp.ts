// Publishes the site's own copies of the newest newsletter's graphics, as
// /announcement-graphics/<content hash>-<width>.webp. The files are made by
// src/data/announcement-images.ts when the site is built, and the home page's
// carousel (AnnouncementsCarousel.astro) is the only thing that uses them.
// When there are no graphics, this route publishes nothing.
import type { APIRoute, GetStaticPaths } from 'astro';
import { getAnnouncementImageFiles } from '../../data/announcements';

export const getStaticPaths = (async () => {
  const files = await getAnnouncementImageFiles();
  return [...files].map(([name, data]) => ({
    params: { file: name.replace(/\.webp$/, '') },
    props: { data },
  }));
}) satisfies GetStaticPaths;

export const GET: APIRoute = ({ props }) =>
  new Response(props.data, { headers: { 'Content-Type': 'image/webp' } });
