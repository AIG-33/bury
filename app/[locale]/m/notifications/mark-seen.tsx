"use client";

import { useEffect } from "react";
import { requestAttentionRefresh } from "@/components/mobile/attention-events";
import { markNotificationsSeen } from "./actions";

/** Marks the feed as read once it has been shown, then refreshes the badges. */
export function MarkNotificationsSeen() {
  useEffect(() => {
    let cancelled = false;
    markNotificationsSeen()
      .then((res) => {
        if (!cancelled && res.ok) requestAttentionRefresh();
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return null;
}
