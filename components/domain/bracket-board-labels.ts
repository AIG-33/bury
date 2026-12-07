import { getTranslations } from "next-intl/server";
import type { BracketBoardLabels } from "@/components/domain/bracket-board";
import type { PlayoffStageKey } from "@/lib/tournaments/round-names";

/** Shared copy of the bracket board (messages `bracketBoard.*`). */
export async function getBracketBoardLabels() {
  const t = await getTranslations("bracketBoard");
  const labels: BracketBoardLabels = {
    tbd: t("tbd"),
    bye: t("bye"),
    walkover: t("walkover"),
    retired: t("retired"),
    champion: t("champion"),
    third_place: t("third_place"),
    stages: t("stages"),
    live: t("live"),
    live_finished: t("live_finished"),
    live_aria: t.raw("live_aria") as string,
  };
  const short: Record<PlayoffStageKey, string> = {
    final: t("short.final"),
    semifinal: t("short.semifinal"),
    quarterfinal: t("short.quarterfinal"),
    round_of_16: t("short.round_of", { size: 16, n: 8 }),
    round_of_32: t("short.round_of", { size: 32, n: 16 }),
  };
  return {
    labels,
    short,
    shortRoundOf: (size: number) => t("short.round_of", { size, n: size / 2 }),
    shortRound: (n: number) => t("short.round", { n }),
    shortQualification: t("short.qualification"),
  };
}
