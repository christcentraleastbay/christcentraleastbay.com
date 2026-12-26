// A calendar file for each service of the coming Sunday, for the Visit page's
// "Add to your calendar" links: /visit/sunday-1000.ics, or one for each of
// two services. They are made when the site is built, for the first Sunday
// whose services had not ended by then (`comingSunday` in site.ts), so they
// move on a week with the rebuild on Sunday afternoon.
import type { APIRoute, GetStaticPaths } from 'astro';
import { calendarFile, zonedTime } from '../../data/calendar.ts';
import { comingSunday, service, site, visitHref } from '../../data/site';

export const getStaticPaths = (() =>
  comingSunday.services.map((sunday) => ({ params: { service: sunday.file.replace(/\.ics$/, '') }, props: sunday }))) satisfies GetStaticPaths;

export const GET: APIRoute = ({ props, site: origin }) => {
  const { start, end, label } = props as (typeof comingSunday.services)[number];
  const { date } = comingSunday;
  const many = comingSunday.services.length > 1;
  return new Response(
    calendarFile({
      uid: `sunday-${date}-${start.replace(':', '')}@${origin?.hostname}`,
      start: zonedTime(date, start, service.timeZone),
      end: zonedTime(date, end, service.timeZone),
      title: `${service.day} Worship${many ? ` (${label})` : ''} at ${site.name}`,
      location: service.address,
      url: new URL(visitHref, origin).href,
      made: new Date(),
    }),
    { headers: { 'Content-Type': 'text/calendar; charset=utf-8' } },
  );
};
