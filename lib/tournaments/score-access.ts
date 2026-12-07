/**
 * Who may write the official result of a tournament match: the owner, an
 * appointed co-admin, or a site admin (platform-wide moderation, e.g. making
 * a live score official when the organizer is unavailable). RLS on `matches` /
 * `tournaments` mirrors this through can_manage_tournament() OR is_admin().
 */
export type ScoreEntryAccess = "owner" | "co_admin" | "site_admin";

export function scoreEntryAccess(args: {
  userId: string;
  ownerId: string;
  isCoAdmin: boolean;
  isSiteAdmin: boolean;
}): ScoreEntryAccess | null {
  if (args.ownerId === args.userId) return "owner";
  if (args.isCoAdmin) return "co_admin";
  if (args.isSiteAdmin) return "site_admin";
  return null;
}
