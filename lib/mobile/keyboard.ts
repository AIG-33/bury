/** Input types that never bring up the on-screen keyboard. */
const NON_TYPING_INPUTS = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

export type FocusedElement = {
  tagName: string;
  type?: string;
  readOnly?: boolean;
  isContentEditable?: boolean;
};

export function opensKeyboard(el: FocusedElement | null): boolean {
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (el.readOnly) return false;
  const tag = el.tagName.toUpperCase();
  if (tag === "TEXTAREA") return true;
  return tag === "INPUT" && !NON_TYPING_INPUTS.has((el.type ?? "text").toLowerCase());
}

/** Smaller viewport changes are browser toolbars, not a keyboard. */
export const KEYBOARD_MIN_HEIGHT = 120;

/**
 * Android can close the keyboard with the back gesture and keep the field
 * focused: once the viewport has shrunk and grown back, the keyboard is gone.
 */
export function keyboardWasDismissed(heights: {
  full: number;
  smallest: number;
  current: number;
}): boolean {
  const { full, smallest, current } = heights;
  return full - smallest >= KEYBOARD_MIN_HEIGHT && full - current < KEYBOARD_MIN_HEIGHT;
}
