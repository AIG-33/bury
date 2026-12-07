import { describe, expect, it } from "vitest";
import {
  LT_DELTA_WAIT_MS,
  decideMyMatchEvents,
  eloKey,
  payloadLineup,
  resultKey,
  schedKey,
  scoreFor,
  signedDelta,
  type ParticipantMatch,
} from "../my-matches";
import { lineupLine, myMatchMessage, roundName } from "../my-match-copy";
import { renderTelegram, renderTemplate } from "../templates";

const SINCE = "2026-12-01T00:00:00.000Z";
const NOW = new Date("2026-12-05T12:00:00.000Z");
const MATCH = "11111111-1111-4111-8111-111111111111";

function lt(over: Partial<ParticipantMatch> = {}): ParticipantMatch {
  return {
    source: "lt",
    matchId: MATCH,
    recipientId: "u1",
    side: 2,
    linkedAt: "2026-11-01T00:00:00.000Z",
    tournamentName: "Minsk Open",
    tournamentRef: "4521",
    round: "round_of_16",
    opponents: ["Иван Петров"],
    partner: null,
    startsAt: null,
    changedAt: "2026-12-05T11:00:00.000Z",
    resultAt: null,
    winnerSide: null,
    sets: [],
    walkover: false,
    ltDelta: null,
    ptDelta: null,
    ...over,
  };
}

const decide = (m: ParticipantMatch, marks: string[] = [], now = NOW) =>
  decideMyMatchEvents(m, new Set(marks), now, SINCE);

describe("decideMyMatchEvents — scheduled", () => {
  it("announces a fresh LT pairing with time TBD", () => {
    const [ev] = decide(lt());
    expect(ev.template).toBe("my_match_scheduled");
    expect(ev.keys).toEqual([`sched:lt:${MATCH}:tbd`]);
    expect(ev.payload.kind).toBe("new");
    expect(ev.linkUrl).toBe("/tournaments/lt/4521");
  });

  it("is idempotent per time version and flags a moved time", () => {
    expect(decide(lt(), [schedKey(lt())])).toEqual([]);
    const timed = lt({ startsAt: "2026-12-06T15:00:00.000Z" });
    const [ev] = decide(timed, [schedKey(lt())]);
    expect(ev.keys).toEqual([`sched:lt:${MATCH}:2026-12-06T15:00:00.000Z`]);
    expect(ev.payload.kind).toBe("time");
  });

  it("skips changes from before launch or before the account was linked", () => {
    expect(decide(lt({ changedAt: "2026-11-20T00:00:00.000Z" }))).toEqual([]);
    expect(decide(lt({ linkedAt: "2026-12-05T11:30:00.000Z" }))).toEqual([]);
  });

  it("skips past slots and PT pairings without a time", () => {
    expect(decide(lt({ startsAt: "2026-12-05T10:00:00.000Z" }))).toEqual([]);
    expect(decide(lt({ source: "pt", linkedAt: null }))).toEqual([]);
    const [ev] = decide(lt({ source: "pt", linkedAt: null, startsAt: "2026-12-07T09:00:00.000Z" }));
    expect(ev.payload.kind).toBe("time");
  });
});

describe("decideMyMatchEvents — results and Elo", () => {
  const played = lt({
    resultAt: "2026-12-05T11:00:00.000Z",
    winnerSide: 2,
    sets: [
      { p1: 4, p2: 6 },
      { p1: 3, p2: 6 },
    ],
  });

  it("waits for the league delta, then sends result + both deltas in one go", () => {
    expect(decide(played)).toEqual([]);
    const [ev] = decide({ ...played, ltDelta: 12, ptDelta: 16 });
    expect(ev.template).toBe("my_match_result");
    expect(ev.keys).toEqual([resultKey(played), eloKey(played)]);
    expect(ev.payload).toMatchObject({ won: true, score: "6-4 6-3", lt_delta: 12, pt_delta: 16 });
  });

  it("sends the result alone after the wait, and the late league delta once", () => {
    const later = new Date(Date.parse(played.resultAt as string) + LT_DELTA_WAIT_MS);
    const [res] = decide(played, [], later);
    expect(res.keys).toEqual([resultKey(played)]);
    expect(res.payload.lt_delta).toBeNull();
    const [elo] = decide({ ...played, ltDelta: -8 }, [resultKey(played)], later);
    expect(elo.template).toBe("my_match_elo");
    expect(decide({ ...played, ltDelta: -8 }, [resultKey(played), eloKey(played)], later)).toEqual(
      [],
    );
  });

  it("does not wait for Elo on a walkover", () => {
    const [ev] = decide(lt({ resultAt: played.resultAt, winnerSide: 1, walkover: true }));
    expect(ev.payload).toMatchObject({ won: false, score: "W/O" });
    expect(ev.keys).toHaveLength(2);
  });

  it("never replays old results", () => {
    expect(decide({ ...played, resultAt: "2026-11-25T00:00:00.000Z", ltDelta: 5 })).toEqual([]);
    const oldButAfterLaunch = new Date("2026-12-20T00:00:00.000Z");
    expect(decide({ ...played, ltDelta: 5 }, [], oldButAfterLaunch)).toEqual([]);
  });

  it("PT result goes out with our delta", () => {
    const pt = {
      ...played,
      source: "pt" as const,
      linkedAt: null,
      ptDelta: -6,
      tournamentRef: null,
    };
    const [ev] = decide(pt);
    expect(ev.payload).toMatchObject({ pt_delta: -6, lt_delta: null });
    expect(ev.linkUrl).toBe("/me/matches");
  });

  it("carries ratings at match time, aligned with the names", () => {
    const doubles = {
      ...played,
      ltDelta: 12,
      partner: "Олег Сидоров",
      opponents: ["Иван Петров", "Пётр Иванов"],
      ratings: { me: 1513, partner: null, opponents: [1490, null] },
    };
    const [ev] = decide(doubles);
    expect(ev.payload).toMatchObject({
      my_elo: 1513,
      partner_elo: null,
      opponent1_name: "Иван Петров",
      opponent1_elo: 1490,
      opponent2_name: "Пётр Иванов",
      opponent2_elo: null,
    });
    expect(payloadLineup(ev.payload)).toEqual({
      me: 1513,
      partner: { name: "Олег Сидоров", elo: null },
      opponents: [
        { name: "Иван Петров", elo: 1490 },
        { name: "Пётр Иванов", elo: null },
      ],
    });
    const later = new Date(Date.parse(played.resultAt as string) + LT_DELTA_WAIT_MS);
    const [elo] = decide(doubles, [resultKey(played)], later);
    expect(elo.payload.my_elo).toBe(1513);
  });

  it("omits the lineup when no rating is known, and keeps the dedup keys", () => {
    const unknown = {
      ...played,
      ltDelta: 12,
      ratings: { me: null, partner: null, opponents: [null] },
    };
    const [ev] = decide(unknown);
    expect(payloadLineup(ev.payload)).toBeNull();
    expect(ev.payload).not.toHaveProperty("my_elo");
    expect(ev.keys).toEqual([resultKey(played), eloKey(played)]);
    expect(decide(unknown, [resultKey(played), eloKey(played)])).toEqual([]);
  });
});

describe("copy", () => {
  it("formats scores, deltas and rounds", () => {
    expect(scoreFor({ side: 1, sets: [{ p1: 7, p2: 5 }], walkover: false })).toBe("7-5");
    expect(signedDelta(12)).toBe("+12");
    expect(signedDelta(-3)).toBe("\u22123");
    expect(signedDelta(0)).toBe("±0");
    expect(roundName("round_of_16", "ru")).toBe("1/8 финала");
    expect(roundName("final", "en")).toBe("Final");
    expect(roundName(null, "ru")).toBeNull();
  });

  const payload = {
    source: "lt",
    match_id: MATCH,
    tournament_name: "Minsk Open",
    tournament_ref: "4521",
    round: "semifinal",
    opponent_name: "Иван Петров",
    partner_name: null,
    won: true,
    score: "6-4 6-3",
    lt_delta: 12,
    pt_delta: 16,
  };

  it("composes the combined result message", () => {
    const msg = myMatchMessage("my_match_result", "ru", payload);
    expect(msg?.subject).toBe("Победа 6-4 6-3");
    expect(msg?.extra).toBe("Эло Лиги +12 · PlayTennis +16");
    expect(msg?.detail).toBe("Иван Петров · Эло Лиги +12 · PlayTennis +16 · Minsk Open");
  });

  it("renders the schedule in Minsk time with TBD fallback", () => {
    const sched = { ...payload, starts_at: "2026-12-06T15:00:00.000Z", kind: "new" };
    expect(myMatchMessage("my_match_scheduled", "ru", sched)?.extra).toMatch(/18:00/u);
    const tbd = myMatchMessage("my_match_scheduled", "en", { ...sched, starts_at: null });
    expect(tbd?.extra).toBe("Minsk Open · Semi-final · date and time TBD");
  });

  it("is wired into Telegram and e-mail", () => {
    const tg = renderTelegram("my_match_result", "ru", payload);
    expect(tg?.text).toContain("Победа 6-4 6-3");
    expect(tg?.text).toContain("/ru/tournaments/lt/4521");
    const mail = renderTemplate("my_match_elo", "en", payload);
    expect(mail.subject).toBe("Liga Tennisa Elo: +12");
    expect(myMatchMessage("my_match_result", "ru", { bogus: true })).toBeNull();
  });

  const rated = {
    ...payload,
    source: "pt",
    tournament_name: null,
    tournament_ref: null,
    round: null,
    lt_delta: null,
    pt_delta: 11,
    my_elo: 1513,
    partner_elo: null,
    opponent1_name: "Иван Петров",
    opponent1_elo: 1490,
  };

  it("shows ratings at match time in every channel", () => {
    const msg = myMatchMessage("my_match_result", "ru", rated);
    expect(msg?.intro).toBe("Вы (1513) — Иван Петров (1490)");
    expect(msg?.detail).toBe("Вы (1513) — Иван Петров (1490) · PlayTennis +11");
    expect(myMatchMessage("my_match_result", "en", rated)?.intro).toBe(
      "You (1513) — Иван Петров (1490)",
    );
    expect(renderTelegram("my_match_result", "ru", rated)?.text).toContain("Вы (1513)");
    expect(renderTemplate("my_match_result", "en", rated).html).toContain("You (1513)");
  });

  it("tags league ratings in LT-match notifications", () => {
    const lt = { ...rated, source: "lt", lt_delta: 12, my_elo: 1710, opponent1_elo: 1690 };
    const ru = myMatchMessage("my_match_result", "ru", lt);
    expect(ru?.intro).toBe("Вы (ЛТ 1710) — Иван Петров (ЛТ 1690) · Лига тенниса");
    expect(ru?.detail).toMatch(/^Вы \(ЛТ 1710\) — Иван Петров \(ЛТ 1690\) · Эло Лиги \+12/u);
    expect(myMatchMessage("my_match_elo", "en", lt)?.intro).toMatch(/^You \(LT 1710\)/u);
    expect(renderTelegram("my_match_result", "ru", lt)?.text).toContain("Вы (ЛТ 1710)");
    expect(renderTemplate("my_match_result", "en", lt).html).toContain("You (LT 1710)");
  });

  it("formats doubles with unknown ratings as bare names", () => {
    const lineup = {
      me: null,
      partner: { name: "Олег", elo: 1500 },
      opponents: [
        { name: "А", elo: 1490 },
        { name: "Б", elo: null },
      ],
    };
    expect(lineupLine(lineup, "ru")).toBe("Вы / Олег (1500) — А (1490) / Б");
  });

  it("renders old payloads without a lineup as before", () => {
    expect(myMatchMessage("my_match_result", "ru", payload)?.intro).toBe(
      "Соперник: Иван Петров · Minsk Open · Полуфинал",
    );
  });
});
