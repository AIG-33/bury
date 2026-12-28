import type { MTab } from "@/components/mobile/m-tab-bar";
import type { MPlaySheetLabels } from "@/components/mobile/m-play-sheet";

type Translator = (key: string) => string;

/** Tab labels shared by every mobile list screen. */
export function getMobileTabLabels(t: Translator): Record<MTab, string> {
  return {
    feed: t("tabs.feed"),
    tournaments: t("tabs.tournaments"),
    play: t("tabs.play"),
    matches: t("tabs.matches"),
    more: t("tabs.more"),
  };
}

/** Labels for the central «Счёт» button and its sheet. */
export function getMobilePlayLabels(t: Translator): MPlaySheetLabels {
  return {
    open: t("play.open"),
    open_match: t("play.open_match"),
    my_match: t("play.my_match"),
    title: t("play.title"),
    subtitle: t("play.subtitle"),
    choose_title: t("play.choose_title"),
    choose_subtitle: t("play.choose_subtitle"),
    other_divider: t("play.other_divider"),
    live_title: t("play.live_title"),
    live_sub: t("play.live_sub"),
    record_title: t("play.record_title"),
    record_sub: t("play.record_sub"),
    find_title: t("play.find_title"),
    find_sub: t("play.find_sub"),
    guest_title: t("play.guest_title"),
    guest_subtitle: t("play.guest_subtitle"),
    guest_body: t("play.guest_body"),
    guest_login: t("play.guest_login"),
    phase_scoring: t("play.phase_scoring"),
    phase_now: t("play.phase_now"),
    phase_today: t("play.phase_today"),
    vs: t("play.vs"),
    match_fallback: t("play.match_fallback"),
    cancel: t("play.cancel"),
  };
}
