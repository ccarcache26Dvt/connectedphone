import { describe, expect, it } from "vitest";
import { validateProfileDescription, validateProfilePhoto } from "./profile-features";

describe("profile validation", () => {
  it("allows a description of 300 characters but not 301", () => {
    expect(() => validateProfileDescription("a".repeat(300))).not.toThrow();
    expect(() => validateProfileDescription("a".repeat(301))).toThrow();
  });
  it("allows photos up to 5 MB", () => {
    expect(() => validateProfilePhoto({ type: "image/jpeg", size: 5 * 1024 * 1024 })).not.toThrow();
    expect(() => validateProfilePhoto({ type: "image/jpeg", size: 5 * 1024 * 1024 + 1 })).toThrow();
  });
  it("rejects videos as profile photos", () => {
    expect(() => validateProfilePhoto({ type: "video/mp4", size: 100 })).toThrow();
  });
});