/** Match the weekly mailing without treating one-off announcements as issues. */
export function isWeeklyNewsletter(title) {
  return /\bweekly\s+newsletter\b/i.test(title);
}
