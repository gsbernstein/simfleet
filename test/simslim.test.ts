import { describe, expect, test } from "bun:test";
import { parseSimSlimSettings, simSlimApplyArgs, simSlimVerified } from "../src/simslim";

const ok = JSON.stringify({ udid: "U", ok: true });
const extra = JSON.stringify({ udid: "U", ok: false, extra: ["com.apple.gamed"] });
const missing = JSON.stringify({ udid: "U", ok: false, missing: ["com.apple.healthd"] });
const autoStatus = JSON.stringify({
  managedDisabled: 173,
  managedTotal: 173,
  booted: true,
  persistent: true,
  auto: true,
  verdict: "slim",
});
const plainStatus = JSON.stringify({
  managedDisabled: 173,
  managedTotal: 173,
  booted: true,
  persistent: true,
  auto: false,
  verdict: "slim",
});

describe("simslim settings", () => {
  test("default to plain slimming", () => {
    const settings = parseSimSlimSettings({}, null);
    expect(simSlimApplyArgs(settings, "U")).toEqual(["on", "U"]);
  });

  test("auto passes the profile and idle time", () => {
    const settings = parseSimSlimSettings({ simslimMode: "auto", simslimIdle: "5m" }, "/p.json");
    expect(simSlimApplyArgs(settings, "U")).toEqual(["auto", "U", "--profile", "/p.json", "--idle", "5m"]);
  });

  test("reject unknown modes, bad durations, and idle without auto", () => {
    expect(() => parseSimSlimSettings({ simslimMode: "off" }, null)).toThrow("simslimMode");
    expect(() => parseSimSlimSettings({ simslimMode: "auto", simslimIdle: "5" }, null)).toThrow("duration");
    expect(() => parseSimSlimSettings({ simslimIdle: "5m" }, null)).toThrow("only applies");
    expect(() => parseSimSlimSettings({ simslimMode: "auto", simslimIdle: "0.4s" }, null)).toThrow("at least 1s");
    expect(() => parseSimSlimSettings({ simslimMode: "auto", simslimIdle: "0.9s" }, null)).toThrow("at least 1s");
    expect(parseSimSlimSettings({ simslimMode: "auto", simslimIdle: "0" }, null).idleSeconds).toBe(0);
  });

  test("truncates fractional durations to whole seconds like SimSlim", () => {
    expect(parseSimSlimSettings({ simslimMode: "auto", simslimIdle: "1.5s" }, null).idleSeconds).toBe(1);
    expect(parseSimSlimSettings({ simslimMode: "auto", simslimIdle: "4.35m" }, null).idleSeconds).toBe(261);
  });
});

const on = { mode: "on", idleSeconds: null } as const;
const autoMode = { mode: "auto", idleSeconds: null } as const;

describe("simslim verification", () => {
  test("plain mode needs an exact match", () => {
    expect(simSlimVerified(on, ok, null)).toEqual({ ok: true });
    expect(simSlimVerified(on, extra, null)).toEqual({
      ok: false,
      reason: "extra services disabled: com.apple.gamed",
    });
    expect(simSlimVerified(on, missing, null)).toEqual({
      ok: false,
      reason: "services not disabled: com.apple.healthd",
    });
  });

  test("auto mode allows the extra jobs auto replaces, but not missing ones", () => {
    expect(simSlimVerified(autoMode, ok, autoStatus)).toEqual({ ok: true });
    expect(simSlimVerified(autoMode, extra, autoStatus)).toEqual({ ok: true });
    expect(simSlimVerified(autoMode, missing, autoStatus)).toEqual({
      ok: false,
      reason: "services not disabled: com.apple.healthd",
    });
  });

  test("auto mode checks the default 30s timeout when simslimIdle is unset", () => {
    expect(simSlimVerified(autoMode, extra, autoStatus, null)).toEqual({ ok: true });
    expect(simSlimVerified(autoMode, extra, autoStatus, "{}")).toEqual({ ok: true });
    expect(simSlimVerified(autoMode, extra, autoStatus, JSON.stringify({ idleSeconds: 30 }))).toEqual({
      ok: true,
    });
    expect(simSlimVerified(autoMode, extra, autoStatus, JSON.stringify({ idleSeconds: 14_400 }))).toEqual({
      ok: false,
      reason: "idle timeout is 4h, config wants 30s (default)",
    });
  });

  test("auto mode rejects a plainly slim simulator and unreadable output", () => {
    expect(simSlimVerified(autoMode, ok, plainStatus)).toEqual({
      ok: false,
      reason: "auto mode is off",
    });
    expect(simSlimVerified(autoMode, "", autoStatus)).toEqual({
      ok: false,
      reason: "could not read simslim verify output",
    });
    expect(simSlimVerified(autoMode, ok, null)).toEqual({
      ok: false,
      reason: "could not read simslim status output",
    });
  });

  test("auto mode checks the idle timeout from auto report", () => {
    const fourHours = parseSimSlimSettings({ simslimMode: "auto", simslimIdle: "4h" }, null);
    expect(fourHours.idleSeconds).toBe(14_400);
    expect(parseSimSlimSettings({ simslimMode: "auto", simslimIdle: "1h30m" }, null).idleSeconds).toBe(5_400);

    // Matching timeout passes even when verify reports auto mode's expected extra job.
    expect(simSlimVerified(fourHours, extra, autoStatus, JSON.stringify({ idleSeconds: 14_400 }))).toEqual({
      ok: true,
    });
    expect(simSlimVerified(fourHours, extra, autoStatus, JSON.stringify({ idleSeconds: 30 }))).toEqual({
      ok: false,
      reason: "idle timeout is 30s, config wants 4h",
    });

    for (const badReport of [null, "", "{}"]) {
      expect(simSlimVerified(fourHours, extra, autoStatus, badReport)).toEqual({
        ok: false,
        reason: "could not read the idle timeout (needs SimSlim 0.18+)",
      });
    }
  });

  test("auto mode distinguishes configured 0 from a missing idle timeout", () => {
    const never = parseSimSlimSettings({ simslimMode: "auto", simslimIdle: "0" }, null);
    expect(simSlimVerified(never, extra, autoStatus, JSON.stringify({ idleSeconds: 0 }))).toEqual({
      ok: true,
    });
    expect(simSlimVerified(never, extra, autoStatus, JSON.stringify({ idleSeconds: 30 }))).toEqual({
      ok: false,
      reason: "idle timeout is 30s, config wants 0",
    });
    for (const missingReport of [null, "{}"]) {
      expect(simSlimVerified(never, extra, autoStatus, missingReport)).toEqual({
        ok: false,
        reason: "could not read the idle timeout (needs SimSlim 0.18+)",
      });
    }
  });
});
