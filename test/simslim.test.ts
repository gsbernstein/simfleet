import { describe, expect, test } from "bun:test";
import { parseSimSlimSettings, simSlimApplyArgs, simSlimVerified } from "../src/simslim";

const ok = JSON.stringify({ udid: "U", ok: true });
const extra = JSON.stringify({ udid: "U", ok: false, extra: ["com.apple.gamed"] });
const missing = JSON.stringify({ udid: "U", ok: false, missing: ["com.apple.healthd"] });
const auto = JSON.stringify({ booted: true, auto: true });
const plain = JSON.stringify({ booted: true });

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
  });
});

const on = { mode: "on", idleSeconds: null } as const;
const autoMode = { mode: "auto", idleSeconds: null } as const;

describe("simslim verification", () => {
  test("plain mode needs an exact match", () => {
    expect(simSlimVerified(on, ok, null)).toBe(true);
    expect(simSlimVerified(on, extra, null)).toBe(false);
  });

  test("auto mode allows the extra jobs auto replaces, but not missing ones", () => {
    expect(simSlimVerified(autoMode, ok, auto)).toBe(true);
    expect(simSlimVerified(autoMode, extra, auto)).toBe(true);
    expect(simSlimVerified(autoMode, missing, auto)).toBe(false);
  });

  test("auto mode rejects a plainly slim simulator and unreadable output", () => {
    expect(simSlimVerified(autoMode, ok, plain)).toBe(false);
    expect(simSlimVerified(autoMode, "", auto)).toBe(false);
    expect(simSlimVerified(autoMode, ok, null)).toBe(false);
  });

  test("auto mode re-applies when the idle time changed", () => {
    const fourHours = parseSimSlimSettings({ simslimMode: "auto", simslimIdle: "4h" }, null);
    expect(fourHours.idleSeconds).toBe(14_400);
    expect(parseSimSlimSettings({ simslimMode: "auto", simslimIdle: "1h30m" }, null).idleSeconds).toBe(5_400);
    expect(simSlimVerified(fourHours, ok, JSON.stringify({ auto: true, idleSeconds: 14_400 }))).toBe(true);
    expect(simSlimVerified(fourHours, ok, JSON.stringify({ auto: true, idleSeconds: 300 }))).toBe(false);
    const never = parseSimSlimSettings({ simslimMode: "auto", simslimIdle: "0" }, null);
    expect(simSlimVerified(never, ok, JSON.stringify({ auto: true }))).toBe(true);
  });
});
