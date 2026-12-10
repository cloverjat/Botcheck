import { describe, expect, it } from "vitest";
import { isFresh, nextCheckAt } from "@/lib/tracking";

const H = 3600_000;
const start = new Date("2026-12-01T00:00:00Z");
const at = (h: number) => new Date(start.getTime() + h * H);

describe("tracking schedule", () => {
  it("every 3 hours for the first 3 days", () => {
    expect(nextCheckAt(start, at(0))!.getTime()).toBe(at(3).getTime());
    expect(nextCheckAt(start, at(70))!.getTime()).toBe(at(73).getTime());
  });
  it("daily after 3 days", () => {
    expect(nextCheckAt(start, at(72))!.getTime()).toBe(at(96).getTime());
  });
  it("stops after 30 days", () => {
    expect(nextCheckAt(start, at(30 * 24 - 2))!.getTime()).toBe(at(30 * 24).getTime());
    expect(nextCheckAt(start, at(30 * 24))).toBeNull();
  });
  it("30-minute cache", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    expect(isFresh("2026-12-10T11:45:00Z", now)).toBe(true);
    expect(isFresh("2026-12-10T11:29:00Z", now)).toBe(false);
    expect(isFresh(null, now)).toBe(false);
  });
});
