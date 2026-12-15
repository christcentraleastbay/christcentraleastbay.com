# Christ Central East Bay redesign review

The previous design surfaces the right information, but the dark split hero,
several equal-weight actions, and repeated shaded cards make first-visit
information compete with everything else. This proposal uses the existing
church mark and approved tagline, with warm paper, evergreen, and a restrained
ochre accent. Source Sans 3 is self-hosted with its SIL Open Font License.

The visitor page moves to `/visit/` with a redirect from the old address.
Upcoming Events links to the latest weekly Mailchimp issue (or the archive if
the feed is unavailable), and Sermons links to the church's YouTube channel.
The Spotify playlist, contact information, directions, giving, reimbursements,
and shared service schedule are retained. The group photo and welcome remain
on the home page, and the community video moves to About Us.

## Photography for the media team

The review uses the existing exterior still as a temporary, face-free hero.
The desktop variant is a prepared 960 × 388 WebP crop; small screens use the
original 960 × 540 version. The group photograph stays in its existing
community context, not in the hero. There are no new images of congregants.

For a final hero, prioritize these shots in order:

1. Wide landscape from the back of the sanctuary during worship. Include the
   rows and front of the room, favor faces turned away or unidentifiable, and
   leave calm space toward the lower left for the welcome panel.
2. A second frame with a taller crop for mobile, showing the sanctuary and
   congregation without foregrounding anyone. Review both crops with the
   church before reuse, especially if any children are recognizable.
3. Optional supporting photos: communion or worship details, refreshments
   being put out, and volunteers setting up. Get church approval and any
   needed permission before using identifiable faces.

## Review checklist

- Build with Node 24 and run `npm run build`. Test the schedule before
  and at the transition using `SITE_BUILD_DATE=2026-12-15` and
  `SITE_BUILD_DATE=2027-01-31`.
- On a pre-transition build, test the client-side switch at the January 31
  Pacific boundary, including kids’ ministry and the footer.
- Check homepage, About Us, Plan your visit, Community and 404 in light and dark mode,
  from a narrow mobile screen through tablet and desktop. Check focus, menu
  disclosure and Escape, reduced motion, internal anchors and outbound links.
- Check feed fallbacks and verify the media team’s final selected image.
- Review the PR preview; do not merge or deploy to production until approved.
