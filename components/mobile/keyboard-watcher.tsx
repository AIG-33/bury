"use client";

import { useEffect } from "react";
import { KEYBOARD_MIN_HEIGHT, keyboardWasDismissed, opensKeyboard } from "@/lib/mobile/keyboard";

const ATTRIBUTE = "data-keyboard-open";
// A tap on a button blurs the field before the click lands. Bringing the bar
// back at once would put it under the finger.
const SHOW_DELAY_MS = 200;

/**
 * Marks <html> while the on-screen keyboard is open, so bars pinned to the
 * bottom (`.hide-on-keyboard`) don't ride up over the field being filled in.
 */
export function KeyboardWatcher() {
  useEffect(() => {
    if (!window.matchMedia("(pointer: coarse)").matches) return;
    const root = document.documentElement;
    const viewport = window.visualViewport;
    const height = () => viewport?.height ?? window.innerHeight;
    let full = height();
    let smallest = full;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const onFocusIn = (e: FocusEvent) => {
      if (!(e.target instanceof HTMLElement) || !opensKeyboard(e.target)) return;
      clearTimeout(timer);
      if (!root.hasAttribute(ATTRIBUTE)) {
        full = height();
        smallest = full;
      }
      root.setAttribute(ATTRIBUTE, "");
    };
    const onFocusOut = () => {
      clearTimeout(timer);
      timer = setTimeout(() => root.removeAttribute(ATTRIBUTE), SHOW_DELAY_MS);
    };
    const onResize = () => {
      if (!root.hasAttribute(ATTRIBUTE)) {
        // Android: tapping the same, still focused field reopens the keyboard
        // without a focus event.
        const active = document.activeElement;
        if (
          active instanceof HTMLElement &&
          opensKeyboard(active) &&
          full - height() >= KEYBOARD_MIN_HEIGHT
        ) {
          smallest = height();
          root.setAttribute(ATTRIBUTE, "");
        }
        return;
      }
      smallest = Math.min(smallest, height());
      if (keyboardWasDismissed({ full, smallest, current: height() })) {
        root.removeAttribute(ATTRIBUTE);
      }
    };

    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    const target: EventTarget = viewport ?? window;
    target.addEventListener("resize", onResize);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      target.removeEventListener("resize", onResize);
      root.removeAttribute(ATTRIBUTE);
    };
  }, []);

  return null;
}
