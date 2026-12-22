/**
 * "on" disables services outright. "auto" (SimSlim 0.17+, iOS 18.5+) starts a disabled service
 * when an installed app asks for it and stops it again once idle.
 */
export const SIMSLIM_MODES = ["on", "auto"] as const;
export type SimSlimMode = (typeof SIMSLIM_MODES)[number];

export type SimSlimSettings = {
  mode: SimSlimMode;
  profilePath: string | null;
  /** How long auto keeps an unused service running, e.g. "5m"; null uses SimSlim's default. */
  idle: string | null;
  /** `idle` in seconds, compared with what `simslim status` reports. */
  idleSeconds: number | null;
};

const DURATION_UNITS: Record<string, number> = { h: 3600, m: 60, s: 1 };

function durationSeconds(duration: string): number {
  let total = 0;
  for (const [, amount, unit] of duration.matchAll(/(\d+(?:\.\d+)?)(h|m|s)/g)) {
    total += Number(amount) * DURATION_UNITS[unit!]!;
  }
  return Math.round(total);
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
  return {
    mode: mode as SimSlimMode,
    profilePath,
    idle: idle as string | null,
    idleSeconds: idle === null ? null : durationSeconds(idle as string),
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

/**
 * Reads `simslim verify --json` and, in auto mode, `simslim status --json`. Auto also disables jobs
 * outside the profile to replace them with on-demand ones, so `verify` reports those as extra there.
 */
export function simSlimVerified(
  settings: Pick<SimSlimSettings, "mode" | "idleSeconds">,
  verifyJson: string,
  statusJson: string | null,
): boolean {
  const verify = parseJson<{ ok?: boolean; missing?: string[] | null }>(verifyJson);
  if (typeof verify?.ok !== "boolean") return false;
  if (settings.mode === "on") return verify.ok;
  const status = statusJson === null ? null : parseJson<{ auto?: boolean; idleSeconds?: number }>(statusJson);
  if (status?.auto !== true || (verify.missing ?? []).length > 0) return false;
  // A changed simslimIdle has to re-apply auto; SimSlim omits idleSeconds when it is 0.
  return settings.idleSeconds === null || (status.idleSeconds ?? 0) === settings.idleSeconds;
}
