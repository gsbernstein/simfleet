/**
 * "on" disables services outright. "auto" (SimSlim 0.17+, iOS 18.5+) starts a disabled service
 * when an installed app asks for it and stops it again once idle.
 */
export const SIMSLIM_MODES = ["on", "auto"] as const;
export type SimSlimMode = (typeof SIMSLIM_MODES)[number];

export type SimSlimSettings = {
  mode: SimSlimMode;
  profilePath: string | null;
  /** How long auto keeps an unused service running, e.g. "5m" (SimSlim 0.18+); null uses SimSlim's default. */
  idle: string | null;
  /** `idle` in seconds, compared with what `simslim auto report` reports. */
  idleSeconds: number | null;
};

const DURATION_UNITS: Record<string, number> = { h: 3600, m: 60, s: 1 };
const DEFAULT_AUTO_IDLE_SECONDS = 30;

function durationSeconds(duration: string): number {
  let total = 0;
  for (const [, amount, unit] of duration.matchAll(/(\d+(?:\.\d+)?)(h|m|s)/g)) {
    total += Number(amount) * DURATION_UNITS[unit!]!;
  }
  // SimSlim truncates to whole seconds; round to microseconds first to absorb float error.
  return Math.floor(Math.round(total * 1e6) / 1e6);
}

export function parseSimSlimSettings(
  config: { simslimMode?: unknown; simslimIdle?: unknown },
  profilePath: string | null,
): SimSlimSettings {
  const mode = config.simslimMode ?? "on";
  if (!SIMSLIM_MODES.includes(mode as SimSlimMode)) {
    throw new Error(`simslimMode must be one of ${SIMSLIM_MODES.join(", ")}; got ${JSON.stringify(mode)}`);
  }
  const idle = config.simslimIdle ?? null;
  if (idle !== null) {
    if (mode !== "auto") throw new Error('simslimIdle only applies with "simslimMode": "auto"');
    if (typeof idle !== "string" || !/^(0|(\d+(\.\d+)?(h|m|s))+)$/.test(idle)) {
      throw new Error(`simslimIdle must be a duration such as "30s" or "5m", or "0" to never stop services`);
    }
  }
  const idleSeconds = idle === null ? null : durationSeconds(idle as string);
  if (idle !== null && idle !== "0" && idleSeconds! < 1) {
    throw new Error('simslimIdle must be at least 1s, or "0" to never stop services');
  }
  return {
    mode: mode as SimSlimMode,
    profilePath,
    idle: idle as string | null,
    idleSeconds,
  };
}

export function simSlimProfileArgs(settings: SimSlimSettings): string[] {
  return settings.profilePath ? ["--profile", settings.profilePath] : [];
}

export function simSlimApplyArgs(settings: SimSlimSettings, udid: string): string[] {
  return [
    settings.mode,
    udid,
    ...simSlimProfileArgs(settings),
    ...(settings.idle === null ? [] : ["--idle", settings.idle]),
  ];
}

function parseJson<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export type SimSlimVerification = { ok: true } | { ok: false; reason: string };

function formatDuration(seconds: number): string {
  const whole = Math.round(seconds);
  if (whole === 0) return "0";
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  let result = "";
  if (hours > 0) result += `${hours}h`;
  if (minutes > 0) result += `${minutes}m`;
  if (secs > 0) result += `${secs}s`;
  return result;
}

/**
 * Reads `simslim verify --json` and, in auto mode, `simslim status --json` plus (when `idleSeconds`
 * is set) `simslim auto report --json`. Auto also disables jobs outside the profile to replace them
 * with on-demand ones, so `verify` reports those as extra there.
 */
export function simSlimVerified(
  settings: Pick<SimSlimSettings, "mode" | "idleSeconds"> & { idle?: string | null },
  verifyJson: string,
  statusJson: string | null,
  reportJson: string | null = null,
): SimSlimVerification {
  const verify = parseJson<{ ok?: boolean; missing?: string[] | null; extra?: string[] | null }>(verifyJson);
  if (typeof verify?.ok !== "boolean") {
    return { ok: false, reason: "could not read simslim verify output" };
  }
  const missing = verify.missing ?? [];
  if (settings.mode === "on") {
    if (verify.ok) return { ok: true };
    const extra = verify.extra ?? [];
    const reasons: string[] = [];
    if (missing.length > 0) reasons.push(`services not disabled: ${missing.join(", ")}`);
    if (extra.length > 0) reasons.push(`extra services disabled: ${extra.join(", ")}`);
    return { ok: false, reason: reasons.join("; ") || "profile does not match" };
  }
  const status = statusJson === null ? null : parseJson<{ auto?: boolean }>(statusJson);
  if (status === null) return { ok: false, reason: "could not read simslim status output" };
  if (status.auto !== true) return { ok: false, reason: "auto mode is off" };
  if (missing.length > 0) return { ok: false, reason: `services not disabled: ${missing.join(", ")}` };
  const report = reportJson === null ? null : parseJson<{ idleSeconds?: unknown }>(reportJson);
  const reportedIdle =
    typeof report?.idleSeconds === "number" && Number.isFinite(report.idleSeconds)
      ? report.idleSeconds
      : null;
  if (settings.idleSeconds !== null) {
    if (reportedIdle === null) {
      return { ok: false, reason: "could not read the idle timeout (needs SimSlim 0.18+)" };
    }
    if (reportedIdle !== settings.idleSeconds) {
      const want = settings.idle ?? formatDuration(settings.idleSeconds);
      return {
        ok: false,
        reason: `idle timeout is ${formatDuration(reportedIdle)}, config wants ${want}`,
      };
    }
  } else if (reportedIdle !== null && reportedIdle !== DEFAULT_AUTO_IDLE_SECONDS) {
    return {
      ok: false,
      reason: `idle timeout is ${formatDuration(reportedIdle)}, config wants ${formatDuration(DEFAULT_AUTO_IDLE_SECONDS)} (default)`,
    };
  }
  return { ok: true };
}
