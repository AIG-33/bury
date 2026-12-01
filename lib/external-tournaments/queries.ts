import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ExternalTournamentRow } from "@/lib/validators/external-tournaments";

const MAX_ROWS = 40;

function todayInMinsk(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Minsk" }).format(new Date());
}

/**
 * Partner-league tournaments with open registration that haven't started
 * yet, soonest first. Failures degrade to an empty list — the section is
 * simply hidden.
 */
export async function loadOpenExternalTournaments(): Promise<ExternalTournamentRow[]> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = (await supabase
    .from("external_tournaments")
    .select(
      "id, source, external_id, name, starts_on, ends_on, city, venue, category, discipline, registration_status, registration_url, participants_count, max_participants, fee_byn, image_url",
    )
    .eq("registration_status", "open")
    .gte("starts_on", todayInMinsk())
    .order("starts_on", { ascending: true })
    .order("name", { ascending: true })
    .limit(MAX_ROWS)) as { data: unknown[] | null; error: { message: string } | null };

  if (error) {
    console.error("[external-tournaments] load failed", { message: error.message });
    return [];
  }
  const rows: ExternalTournamentRow[] = [];
  for (const raw of data ?? []) {
    const parsed = ExternalTournamentRow.safeParse(raw);
    if (parsed.success) rows.push(parsed.data);
  }
  return rows;
}
