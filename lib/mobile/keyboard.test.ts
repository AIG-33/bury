import { describe, expect, it } from "vitest";
import { keyboardWasDismissed, opensKeyboard } from "./keyboard";

describe("opensKeyboard", () => {
  it("is true for fields people type into", () => {
    expect(opensKeyboard({ tagName: "INPUT", type: "password" })).toBe(true);
    expect(opensKeyboard({ tagName: "input", type: "email" })).toBe(true);
    expect(opensKeyboard({ tagName: "TEXTAREA" })).toBe(true);
    expect(opensKeyboard({ tagName: "DIV", isContentEditable: true })).toBe(true);
  });

  it("is false for everything else", () => {
    expect(opensKeyboard(null)).toBe(false);
    expect(opensKeyboard({ tagName: "BUTTON" })).toBe(false);
    expect(opensKeyboard({ tagName: "SELECT" })).toBe(false);
    expect(opensKeyboard({ tagName: "INPUT", type: "checkbox" })).toBe(false);
    expect(opensKeyboard({ tagName: "INPUT", type: "text", readOnly: true })).toBe(false);
  });
});

describe("keyboardWasDismissed", () => {
  it("needs the viewport to shrink first and then grow back", () => {
    expect(keyboardWasDismissed({ full: 844, smallest: 844, current: 844 })).toBe(false);
    expect(keyboardWasDismissed({ full: 844, smallest: 508, current: 508 })).toBe(false);
    expect(keyboardWasDismissed({ full: 844, smallest: 508, current: 844 })).toBe(true);
  });

  it("ignores browser toolbars sliding in and out", () => {
    expect(keyboardWasDismissed({ full: 844, smallest: 780, current: 844 })).toBe(false);
  });
});
