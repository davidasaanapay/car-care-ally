import { expect, test } from "bun:test";
import { wallTimeToIso } from "../src/lib/date-time";
test("Eastern booking uses the selected timezone, not the browser timezone", () => {
  expect(wallTimeToIso("2026-12-10T10:00", "America/New_York")).toBe("2026-12-10T15:00:00.000Z");
});
test("Pacific booking uses the selected timezone", () => {
  expect(wallTimeToIso("2026-12-10T10:00", "America/Los_Angeles")).toBe("2026-12-10T18:00:00.000Z");
});
test("nonexistent daylight-saving time is rejected", () => {
  expect(() => wallTimeToIso("2026-03-08T02:30", "America/New_York")).toThrow();
});