/** Window event that makes every mounted attention badge refetch /api/attention. */
export const ATTENTION_REFRESH_EVENT = "pt:attention-refresh";

export function requestAttentionRefresh(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(ATTENTION_REFRESH_EVENT));
}
