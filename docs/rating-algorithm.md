# Rating algorithm — Onboarding quiz + Elo + Seasonal Race

This is the canonical reference for the math. Anyone (admin or AI agent) modifying the algorithm must read it first.

## 1. Configuration source of truth

Stored in `rating_algorithm_config` (versioned). The **active** row (single, `is_active=true`) is read by:

- `lib/quiz/engine.ts` — for starting Elo
- `lib/rating/elo.ts` — for match recompute
- `lib/rating/race.ts` — for seasonal race scoring

Default JSON shape:

```json
{
  "start_elo": {
    "base": 1000,
    "clamp": [800, 2200],
    "experience_per_year": 20,
    "tournaments_bonus_per_5": 50
  },
  "k_factors": {
    "provisional": 60,
    "intermediate": 32,
    "established": 20,
    "provisional_until_n_matches": 10,
    "intermediate_until_n_matches": 30
  },
  "multipliers": {
    "friendly": 0.5,
    "tournament": 1.0,
    "tournament_final": 1.25
  },
  "season": {
    "default_length_days": 182,
    "scoring": {
      "match_win": 10,
      "match_loss": 1,
      "tournament_win": 50,
      "tournament_final": 30,
      "tournament_semifinal": 15
    },
    "top_n_for_prizes": 3
  },
  "margin_of_victory_enabled": false
}
```

## 2. Onboarding quiz

### Default question set (10 questions; admin can edit any time)

| #   | code                    | type          | options & weights                                                          |
| --- | ----------------------- | ------------- | -------------------------------------------------------------------------- |
| 1   | `years_played`          | number        | weight = `experience_per_year * value`                                     |
| 2   | `frequency_per_week`    | single_choice | rare(0): 0; 1–2(1): +30; 3+(2): +80                                        |
| 3   | `had_coach`             | single_choice | no: 0; yes_amateur: +30; yes_pro: +120                                     |
| 4   | `tournaments_played`    | number        | weight = `tournaments_bonus_per_5 * floor(value/5)`                        |
| 5   | `best_result`           | single_choice | none: 0; club_top8: +50; club_winner: +120; regional: +200; national: +350 |
| 6   | `serve_self_eval`       | scale (1–10)  | weight = `(value - 5) * 15`                                                |
| 7   | `forehand_self_eval`    | scale (1–10)  | weight = `(value - 5) * 12`                                                |
| 8   | `backhand_self_eval`    | scale (1–10)  | weight = `(value - 5) * 12`                                                |
| 9   | `movement_self_eval`    | scale (1–10)  | weight = `(value - 5) * 10`                                                |
| 10  | `current_self_estimate` | single_choice | beginner: -100; intermediate: 0; advanced: +200; expert: +400              |

### Algorithm

```
elo = start_elo.base
for each question:
  elo += weight(answer)
elo = clamp(elo, start_elo.clamp[0], start_elo.clamp[1])
return round(elo)
```

### Honesty correction

Players naturally over-estimate. Defense:

- First `provisional_until_n_matches` rated matches use `K = 60` (very high).
- After: `K = 32` for next `intermediate_until_n_matches − provisional_until_n_matches` matches.
- Then `K = 20`.

This means: a player who put themselves at 1800 but realistically is 1300 will lose ~30–50 Elo per loss in the first phase. After ~5 losses they'll be near their real level.

## 3. Elo formula

Standard:

```
expected(a, b) = 1 / (1 + 10^((R_b - R_a) / 400))
delta(a)       = K * multiplier * (S - expected(a, b))
```

Where:

- `K` from §2 (depends on `rated_matches_count`)
- `multiplier` from `multipliers` block (friendly/tournament/final)
- `S = 1` if A won, `0` if A lost (no draws in tennis)

### Doubles

For a doubles match, treat each pair as a single "team Elo" = average of partner Elos. Compute team delta. Apply the SAME delta to both team members. Reason: simple, fair-enough for amateur play; partner-effect modeling is Phase 3.

### Margin-of-victory (optional)

If `margin_of_victory_enabled = true`, multiply delta by:

```
mov_factor = 1 + 0.3 * (game_diff / total_games)
```

Capped to `[0.7, 1.5]`. Default OFF — keeps math intuitive.

## 4. Match recompute (server-side, Postgres function)

```sql
create or replace function recalc_match_elo(p_match_id uuid)
returns void
language plpgsql
security definer
as $$
declare
  m record;
  algo jsonb;
  k_p1 int; k_p2 int;
  mult numeric;
  ea numeric; eb numeric;
  delta_p1 int; delta_p2 int;
  old_p1 int; old_p2 int;
begin
  select * into m from matches where id = p_match_id and outcome='completed' for update;
  if not found then raise exception 'match not completed'; end if;

  select config into algo from rating_algorithm_config where is_active=true limit 1;

  -- choose multiplier
  mult := case
    when m.tournament_id is null then (algo->'multipliers'->>'friendly')::numeric
    when (m.bracket_slot is not null and m.round = (
      select max(round) from matches where tournament_id = m.tournament_id))
      then (algo->'multipliers'->>'tournament_final')::numeric
    else (algo->'multipliers'->>'tournament')::numeric
  end;
  mult := coalesce(m.multiplier, mult);

  -- read profiles, lock both
  perform 1 from profiles where id in (m.p1_id, m.p2_id) order by id for update;
  select current_elo into old_p1 from profiles where id = m.p1_id;
  select current_elo into old_p2 from profiles where id = m.p2_id;

  -- K factors
  k_p1 := case
    when (select rated_matches_count from profiles where id=m.p1_id) < (algo->'k_factors'->>'provisional_until_n_matches')::int then (algo->'k_factors'->>'provisional')::int
    when (select rated_matches_count from profiles where id=m.p1_id) < (algo->'k_factors'->>'intermediate_until_n_matches')::int then (algo->'k_factors'->>'intermediate')::int
    else (algo->'k_factors'->>'established')::int
  end;
  k_p2 := case
    when (select rated_matches_count from profiles where id=m.p2_id) < (algo->'k_factors'->>'provisional_until_n_matches')::int then (algo->'k_factors'->>'provisional')::int
    when (select rated_matches_count from profiles where id=m.p2_id) < (algo->'k_factors'->>'intermediate_until_n_matches')::int then (algo->'k_factors'->>'intermediate')::int
    else (algo->'k_factors'->>'established')::int
  end;

  ea := 1.0 / (1.0 + power(10.0, (old_p2 - old_p1)::numeric / 400.0));
  eb := 1.0 - ea;

  if m.winner_side = 'p1' then
    delta_p1 := round(k_p1 * mult * (1 - ea));
    delta_p2 := round(k_p2 * mult * (0 - eb));
  else
    delta_p1 := round(k_p1 * mult * (0 - ea));
    delta_p2 := round(k_p2 * mult * (1 - eb));
  end if;

  update profiles set current_elo = old_p1 + delta_p1, rated_matches_count = rated_matches_count + 1, elo_status = case when rated_matches_count + 1 >= (algo->'k_factors'->>'provisional_until_n_matches')::int then 'established' else 'provisional' end where id = m.p1_id;
  update profiles set current_elo = old_p2 + delta_p2, rated_matches_count = rated_matches_count + 1, elo_status = case when rated_matches_count + 1 >= (algo->'k_factors'->>'provisional_until_n_matches')::int then 'established' else 'provisional' end where id = m.p2_id;

  insert into rating_history (player_id, match_id, old_elo, new_elo, k_factor, multiplier, reason)
  values (m.p1_id, m.id, old_p1, old_p1 + delta_p1, k_p1, mult, 'match'),
         (m.p2_id, m.id, old_p2, old_p2 + delta_p2, k_p2, mult, 'match');
end;
$$;
```

## 5. Seasonal Race

For an active season `S` with `[starts_on, ends_on]`:

```
points(player) = sum over rating_history rows in [starts_on, ends_on] where reason='match':
  if delta > 0: scoring.match_win
  else:         scoring.match_loss
+ sum over tournament finishes:
  scoring.tournament_win   if 1st
  scoring.tournament_final if finalist
  scoring.tournament_semifinal if semifinalist
```

Top-N stored in `seasons.winners` JSONB on close.

## 6. Tests (Vitest — non-negotiable)

In `lib/rating/__tests__/start-elo.test.ts` and `elo.test.ts`:

- Quiz with all-zero answers → exactly `base` (clamped if needed).
- Quiz with extreme answers → upper clamp.
- Provisional player loses 5 in a row → drops by ~30–60 each.
- Two equal Elo players, A wins → A gains exactly `K * mult` (rounded).
- Big upset (Elo diff 400) → loser drops big, winner gains big.
- Doubles average team Elo correctness.

## 7. UI for admin editor

`/admin/algorithm` page — single form with sections matching the JSON shape, each with `<HelpTooltip>` explaining the field. "Save" creates a new `rating_algorithm_config` row with `version = max+1` and `is_active=true`; previous becomes inactive (single active invariant).

`/admin/onboarding-quiz` — list of questions sortable by drag, each question editable in modal; "Publish" creates new `quiz_versions` row + copies/edits questions to it (versions are immutable after publish).

## 8. Unified replay: PlayTennis + Liga Tennisa

Engine: Postgres `recalc_ratings_full(p_trigger, p_force, p_dry_run)` (migration `20261203160000_unified_rating_replay.sql`). TypeScript reference with Vitest: `lib/rating/replay.ts`; the SQL output was reconciled row-by-row against it on production data.

**Who is rated.** A player who linked their Liga Tennisa (LT) account (`external_ratings.external_id` = `external_players.external_id`) has ONE rating: every rated LT match of that identity is applied to their profile. LT players without an account get a hidden shadow rating (`external_player_ratings`, admin-only, never shown) so LT opponents have a real strength.

**Which matches count.**

| Source       | Rated                                                                                    | Skipped                                                                                      |
| ------------ | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| PlayTennis   | `completed`, `retired_*`, `dsq_*` with a winner and both sides (doubles: all 4 distinct) | walkovers, auto-byes, pending/cancelled                                                      |
| Liga Tennisa | winner known, ≥1 real set, every player known                                            | no result, W/O, no score, One Point Slam "1-0" formats, missing player, player on both sides |

Doubles feed the doubles ladder (team = average), singles the singles ladder. LT `final` round uses the `tournament_final` multiplier, everything else `tournament`.

**Duplicates.** An LT match whose players are ALL linked and that matches one of our rated matches (same players, any side order, ±1 Europe/Minsk calendar day) is skipped — ours wins.

**Order.** `ts` (ours: `played_at`; LT: `played_at`, else tournament start 12:00 Minsk), then tie key (round/stage + bracket slot/position), then id — byte order. Deterministic and idempotent.

**Seeds.**

- Profile: `current_elo − Σ recorded match deltas` and `rated_matches_count − #match rows` — quiz / LT-import seeds, manual adjustments and pre-history match counts survive. A never-touched ladder (1000, no history) of a linked player starts at the LT level seed instead.
- Shadow: level of the player's first levelled LT event — Rookies 1000, Satellite 1150, Futures 1350, Challenger 1600, Masters 1700, Supreme 1850; 1250 when only seen in unlevelled events (team cups). Calibrated on LT ratings of linked players; on production data it predicts LT results better than a flat 1000 (accuracy 60.1% vs 54.1%, log-loss 0.656 vs 0.711). «Legger» and «Pro» are open-level events and deliberately have no level seed: adding Legger 1500 / Pro 1850 (their median LT ratings) lowered the match with LT ratings (singles shadows 0.952 → 0.940).
- **Doubles start from singles.** At a player's first doubles match (doubles ladder with 0 rated matches), if the singles ladder already has at least one rated match, the doubles Elo starts from the **current singles Elo** instead of the seed above. K stays provisional, so doubles results correct it quickly. Applies to profiles and shadows alike, in the replay (`recalc_ratings_full`, migration `20261223180000`) and in the incremental recalc (`doublesStartElo` in `lib/rating/elo.ts`). Why: LT history before our import window (2026) is not imported, so a long-time LT player's doubles ladder used to start from the coarse level of their first 2026 doubles event (e.g. singles 1712 → doubles start 1350 → 1230 after 31 matches, LT doubles 1640). Checked against LT's own doubles ratings (players with ≥ 5 doubles matches): correlation 0.73 → 0.86 for linked players (mean abs. error 118 → 101), 0.82 → 0.84 for shadows (153 → 136); singles unchanged. Variants tested and rejected: only with ≥ 5 singles matches (no effect — first doubles matches come early), half-way average (0.84 / 0.82), max(seed, singles) (inflates the pool by +44).
- History rows of deleted PlayTennis matches keep their delta at their original time.

**When it runs.** After every LT cron sync (`stats.ratings` in `external_sync_runs`), on LT link/unlink, and from `/admin/rating` («Полный пересчёт», dry-run preview first). It skips itself when the input fingerprint (config + seeds + ordered events) equals the last applied run. The incremental per-match recalc stays for instant feedback on confirm; the next replay re-places back-dated matches exactly. Every call is journaled in `rating_recalc_runs`. ~0.8 s on ~4.7k rated events.

**Output.** `rating_history` rows with `source = 'liga_tennisa'` + `external_match_id` for LT matches (minimal diff, unchanged rows keep their ids), updated `profiles` Elo/count/status, rebuilt shadow table. No notifications (our matches don't send rating notifications either).

## 9. Rating at match time

Every place that shows a result also shows each player's rating **before** the match (muted «1513») next to the change («(+12)»), so old results read with the ratings of their day.

| Ladder       | Source                                                                                                                                                                                                                                                                                                              | Coverage                                                                                                                                                                                                               |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PlayTennis   | `rating_history.old_elo` / `new_elo` per player × rated match (`match_id` for ours, `external_match_id` for LT matches of linked players). Written by the per-match recalc on confirm and rewritten by every `recalc_ratings_full()` replay, so it is always the replayed value. Singles / doubles by `discipline`. | All rated history: ours since 2026-05, LT matches of linked players since 2024-04.                                                                                                                                     |
| Liga Tennisa | `external_player_elo_history` rows with `source = 'match'`: before = `elo_after − delta`, exposed per (LT match, LT player id) by the view `external_match_lt_elo` (migration `20261207110000`).                                                                                                                    | Attributed changes only (one new result between two observations), synced since 2026-12-04 (matches played from 2026-11-14). Earlier LT matches have no league rating at match time — the league publishes no history. |

Not shown anywhere (UI or notifications): shadow ratings of unlinked LT players (`external_player_ratings`) — they stay a hidden calculation input. Walkovers carry no rating (not rated). Unknown ratings are simply omitted, without a note.

**Notifications.** «My match» result / league-Elo notifications (`lib/notifications/my-matches*.ts`) carry the same ratings — «Вы (1513) — Иванов (1490)» in e-mail, Telegram and the in-app feed: PlayTennis Elo for our matches, the league's Elo for LT matches (plus the PlayTennis delta of linked players). Stored flat in the payload (`my_elo`, `partner_elo`, `opponent{1,2}_name` / `_elo`); dedup keys are unchanged and older payloads render as before.

Code: `lib/matches/elo-delta.ts` (`EloChange = { delta, before }`, lookups), feed rows (`FeedPlayer.eloBefore` / `ltEloBefore`), `lib/rating/at-match.ts` (own match lists), badge `components/match/elo-delta-badge.tsx`.

**Chart tooltips.** A tapped point of the PT chart names its match (`lib/rating/chart-points.ts`): result, opponents with their rating at match time, score viewer first, event («Лига тенниса» + tournament, or friendly). Rows without a match say why (start rating / adjustment, deleted match). On the league chart an attributed point names its match; a plain snapshot lists the player's played matches between the previous observation and this one (up to 4), and the first observation is marked as the start of the archive.
