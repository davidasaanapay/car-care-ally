import { describe, expect, test } from "bun:test";
import { recipientForEmail, emailContent } from "./customer-email";

describe("customer email recipient rules", () => {
  test("signed-in appointments use the account address", () => {
    expect(recipientForEmail("account-id", "customer@example.com", "guest@example.com")).toBe("customer@example.com");
  });
  test("guest appointments use the booking address", () => {
    expect(recipientForEmail(null, null, "guest@example.com")).toBe("guest@example.com");
  });
  test("missing account address never falls back to an unrelated guest", () => {
    expect(recipientForEmail("account-id", null, "guest@example.com")).toBeNull();
  });
  test("stage estimates respect the specialist timezone", () => {
    expect(emailContent("stage-change", { eta: "2026-12-10T15:00:00Z" }, "America/New_York").text).toContain("10:00 AM");
  });
});