# Guest participants

A **guest** is a tournament participant without a PlayTennis account. The organizer adds them by name, optionally tied to a Liga Tennisa (LT) player. Typical case: a club event where a few players have never signed up.

## Data model

A guest is a `profiles` row with `is_guest = true` and **no auth user**. `profiles.id` has no FK to `auth.users`, so the row can exist on its own. Every table that references players (`tournament_participants`, `matches.p1_id…p2_partner_id`, live score, groups, brackets) keeps working unchanged. There are no parallel guest columns to keep in sync.

| Column                              | Meaning                                                 |
| ----------------------------------- | ------------------------------------------------------- |
| `profiles.is_guest`                 | `true` for guests, default `false`                      |
| `profiles.guest_external_player_id` | LT player (`external_players.id`), `on delete set null` |
| `profiles.guest_created_by`         | Organizer who created the guest, `on delete set null`   |

Constraints:

- Guest fields must be empty unless `is_guest`.
- There is at most one guest per LT player (partial unique index). A second tournament re-uses the same guest.

Guests are created with `visible_in_find_player = false`, `visible_in_leaderboard = false` and all notification flags off, the same as an anonymised account. That keeps them out of the player catalogue, the leaderboards, find-player and the "add participant" picker.

### Security

- `trg_profiles_protect_guest` stops API users (`anon` / `authenticated`, non-admin) from inserting a guest or changing guest fields. Without it, anyone could flag their own profile as a guest and get it merged into another account. SECURITY DEFINER functions and the service role pass.
- `add_tournament_guest(tournament, first, last, lt_player)` can be called by the owner, a co-organizer or an admin. It is refused when:
  - the tournament is running, finished or cancelled;
  - the tournament is doubles (guests in pairs are not supported yet);
  - the tournament is full;
  - the guest is already in this tournament;
  - the LT player already belongs to a real account (`guest_lt_has_account`; add the account instead).

  The guest is added as `approved`, and no notification is sent.

- `public_player_basic` exposes `is_guest` and `guest_external_player_id`. The avatar falls back to the LT player photo.

## Merge into a real account

`merge_guest_profile(guest, account)` moves every participant row and every match side from the guest to the account, then deletes the guest row. It returns the number of match sides moved. It is refused (`guest_merge_conflict`) when the guest and the account are in the same tournament.

Who can merge:

- Admins can merge any guest.
- An organizer can merge only a guest whose tournaments they all manage, or a guest they created that plays nowhere yet.
- Merging happens automatically through the `trg_external_ratings_merge_guest` trigger when a user links the LT player a guest stands for. A conflict is logged as a warning and never blocks the LT link.

The organizer UI has a «Привязать к аккаунту» button on each guest row. Its confirmation names the consequences, and the merge cannot be undone.

## Elo

Guests have no PlayTennis rating, and **matches with a guest on any side are not rated**, even in a rated tournament. This applies in `lib/rating/recalc.ts`, `lib/rating/club-recalc.ts` and `recalc_ratings_full`.

Why not rate them:

- A guest's rating is unknown. Seeding them at the default 1000 would hand their opponents and partners free or lost points.
- The LT shadow rating lives on another scale. It is also recomputed by the LT replay, so mixing it into PlayTennis matches would couple the two systems.

After a merge, the matches belong to a real account. If their tournament is rated, the next full replay (`recalc_ratings_full`, e.g. triggered by `lt_link`) rates them.

Seeding by rating uses the guest's LT rating when the guest has an LT player (doubles LT rating for ladders, singles otherwise). Otherwise it uses 1000, so the guest sits at the bottom.

## Notifications

`notifyUser` returns early for guests, and `buildTournamentMatchNotifications` skips guest recipients but still names them as opponents. Guests never get email, Telegram or in-app items.

## Public pages

- Web and `/m` participant lists show the name with a «Гость» badge and the LT rating linking to the LT profile (`rel="nofollow noopener noreferrer"`). There is no PlayTennis profile link.
- Match cards and brackets keep their usual `/players/[id]` links. For a guest, that page forwards to `/players/lt/[externalId]` when an LT player is set, and returns 404 otherwise.

## Not in scope (yet)

- Guests as the second player of a doubles pair.
- Editing a guest's name (remove the guest and add them again before the start).
