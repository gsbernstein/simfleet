import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { parseSimSlimSettings, type SimSlimMode } from "./simslim";

export const APP_ENVIRONMENTS = ["development", "staging", "preprod", "production"] as const;
export const BUILD_MODES = ["debug", "release"] as const;

export type AppEnvironment = (typeof APP_ENVIRONMENTS)[number];
export type BuildMode = (typeof BUILD_MODES)[number];

type Variant = {
  appName: string;
  bundleId: string;
  scheme: string;
  googleServicesFile?: string;
  portRange: readonly [number, number];
};

type NativeShell = Omit<Variant, "portRange"> & {
  legacySchemes?: string[];
  /** Android application ID when it differs from the iOS bundle identifier. */
  androidPackage?: string;
};

/**
 * Values may reference `{environment}`, `{mode}`, and `{port}`. Release bundling
 * renders the same templates with `{port}` set to `embedded`.
 */
type EnvTemplate = Record<string, string>;

export type ProjectConfigFile = {
  schemaVersion: 1;
  projectName: string;
  nativeAuth?: {
    provider: string;
    allowedAppIdentifiers: string[];
  };
  nativeShells: Record<BuildMode, NativeShell>;
  environments: Record<AppEnvironment, { envFile?: string; portRange: [number, number] }>;
  /** Host directory names; defaults derive from projectName. */
  stateDirectoryName?: string;
  cacheDirectoryName?: string;
  simslimProfile?: string;
  /** "on" (default) disables services; "auto" starts them on demand (SimSlim 0.17+, iOS 18.5+). */
  simslimMode?: SimSlimMode;
  /** With "auto", how long an unused service stays up, e.g. "5m"; "0" never stops it (SimSlim 0.18+). */
  simslimIdle?: string;
  /** Slim every booted device automatically unless opted out (default true). */
  autoSlim?: boolean;
  /** Process names the dashboard treats as "the app" when attributing memory. */
  appProcessNames?: string[];
  metro?: {
    env?: EnvTemplate;
    modeEnv?: Partial<Record<BuildMode, EnvTemplate>>;
  };
  release?: {
    entryFile?: string;
  };
  nativeFingerprint?: {
    rootFiles?: string[];
    sourceDirectories?: string[];
    localNativeDirectories?: string[];
    localNativeFiles?: string[];
  };
  worktrees?: {
    baseRef?: string;
    overlayFiles?: string[];
    removedFiles?: string[];
    sharedPaths?: string[];
    /** Skill directories (relative to the main checkout) linked into new worktrees. */
    skills?: string[];
    /** Home-directory entries surfaced as extra checkouts when their name has one of these prefixes. */
    legacyHomePrefixes?: string[];
  };
  android?: {
    /** Launcher activity; defaults to the package's resolved launcher. */
    activity?: string;
    /** Extra avdslim flags applied to boot/slim (e.g. ["--keep=com.google.android.apps.maps"]). */
    avdslimArgs?: string[];
  };
};

export const PROJECT_CONFIG_RELATIVE_PATH = path.join(".sim-fleet", "project.json");

function hasProjectConfig(directory: string): boolean {
  return fs.existsSync(path.join(directory, PROJECT_CONFIG_RELATIVE_PATH));
}

function checkoutFor(directory: string): { top: string; main: string | null } | null {
  const result = spawnSync(
    "git",
    ["-C", directory, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  );
  if (result.status !== 0) return null;
  const [top, commonDirectory] = result.stdout.trim().split("\n");
  return {
    top,
    main: path.basename(commonDirectory) === ".git" ? path.dirname(commonDirectory) : null,
  };
}

export type ProjectLocation = {
  /** Directory holding `.sim-fleet/project.json`, in the main checkout when it has one. */
  projectRoot: string;
  /** Checkout that `projectRoot` lives in; `git worktree list` paths are siblings of it. */
  repoRoot: string;
  /** Where the app sits inside every checkout: "" for a root app, "apps/mobile" in a monorepo. */
  appDirectory: string;
};

/**
 * The fleet always runs against the main checkout: that is where shared
 * dependencies, skills, and the worktree overlay live. Running the CLI from a
 * linked feature worktree therefore resolves to its main checkout, at the same
 * subdirectory when the app lives inside a monorepo.
 */
export function projectLocation(start: string): ProjectLocation {
  let directory = fs.realpathSync(path.resolve(start));
  for (;;) {
    if (hasProjectConfig(directory)) break;
    const parent = path.dirname(directory);
    if (parent === directory) {
      throw new Error(
        `No ${PROJECT_CONFIG_RELATIVE_PATH} found in ${start} or its parents. ` +
          "Run simfleet from a project that declares one, or set SIM_FLEET_PROJECT_ROOT.",
      );
    }
    directory = parent;
  }
  const checkout = checkoutFor(directory);
  if (!checkout) return { projectRoot: directory, repoRoot: directory, appDirectory: "" };
  const appDirectory = path.relative(checkout.top, directory);
  const mainProject = checkout.main && path.join(checkout.main, appDirectory);
  return mainProject && hasProjectConfig(mainProject)
    ? { projectRoot: mainProject, repoRoot: checkout.main as string, appDirectory }
    : { projectRoot: directory, repoRoot: checkout.top, appDirectory };
}

export function loadProjectConfig(projectRoot: string): ProjectConfigFile {
  const projectConfigPath = path.join(projectRoot, PROJECT_CONFIG_RELATIVE_PATH);
  const config = JSON.parse(fs.readFileSync(projectConfigPath, "utf8")) as ProjectConfigFile;
  if (config.schemaVersion !== 1) {
    throw new Error(`Unsupported simulator fleet project schema in ${projectConfigPath}`);
  }
  for (const [mode, shell] of Object.entries(config.nativeShells)) {
    if (config.nativeAuth && !config.nativeAuth.allowedAppIdentifiers.includes(shell.bundleId)) {
      throw new Error(
        `${mode} native shell ${shell.bundleId} is not declared in nativeAuth.allowedAppIdentifiers`,
      );
    }
    if (shell.bundleId.includes(".wt")) {
      throw new Error(`${mode} native shell must not use a worktree-derived bundle identifier`);
    }
    if (!shell.googleServicesFile) continue;
    const googleServicesPath = path.resolve(projectRoot, shell.googleServicesFile);
    if (!fs.existsSync(googleServicesPath)) {
      throw new Error(
        `${mode} native shell GoogleService-Info file is missing: ${googleServicesPath}`,
      );
    }
    if (
      !fs.readFileSync(googleServicesPath, "utf8").includes(`<string>${shell.bundleId}</string>`)
    ) {
      throw new Error(
        `${mode} native shell ${shell.bundleId} does not match ${shell.googleServicesFile}`,
      );
    }
  }
  return config;
}

const location = projectLocation(process.env.SIM_FLEET_PROJECT_ROOT || process.cwd());
export const PROJECT_ROOT = location.projectRoot;
export const REPO_ROOT = location.repoRoot;
export const APP_DIRECTORY = location.appDirectory;

/** The app's directory inside a worktree, where Expo and the native projects live. */
export function appPath(worktreePath: string): string {
  return path.join(worktreePath, APP_DIRECTORY);
}

/** The app's Expo CLI; npm/yarn workspaces hoist it to the worktree root. */
export function expoBinaryPath(worktreePath: string): string {
  const root = path.resolve(worktreePath);
  for (let dir = appPath(worktreePath); ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, "node_modules", ".bin", "expo");
    if (fs.existsSync(candidate) || dir === root || dir === path.dirname(dir)) return candidate;
  }
}

const projectConfig = loadProjectConfig(PROJECT_ROOT);
export const PROJECT_CONFIG = projectConfig;

/**
 * Native shells are shared by every runtime environment. Environment-specific
 * API keys and endpoints belong to the JS bundle served by a lane, so changing
 * staging/preprod/production must never force a native build.
 */
export const NATIVE_SHELLS: Record<BuildMode, NativeShell> = {
  debug: projectConfig.nativeShells.debug,
  release: projectConfig.nativeShells.release,
};

export function androidPackageFor(mode: BuildMode): string {
  return NATIVE_SHELLS[mode].androidPackage || NATIVE_SHELLS[mode].bundleId;
}

/**
 * Bundle identifiers are stable native identities, never worktree identities.
 * Worktree isolation comes from assigning one device and Metro port per lane.
 */
export const VARIANTS = Object.fromEntries(
  APP_ENVIRONMENTS.map((environment) => [
    environment,
    Object.fromEntries(
      BUILD_MODES.map((mode) => [
        mode,
        { ...NATIVE_SHELLS[mode], portRange: projectConfig.environments[environment].portRange },
      ]),
    ),
  ]),
) as unknown as Record<AppEnvironment, Record<BuildMode, Variant>>;

function defaultDirectoryName(): string {
  return `${projectConfig.projectName} Sim Fleet`;
}

export const FLEET_CONFIG = {
  host: "127.0.0.1",
  dashboardPort: Number(process.env.SIM_FLEET_UI_PORT || 8790),
  browserControlPort: Number(process.env.SIM_FLEET_CONTROL_PORT || 8421),
  metroMaxWorkers: Number(process.env.SIM_FLEET_METRO_WORKERS || 1),
  stateDirectory: path.join(
    os.homedir(),
    "Library",
    "Application Support",
    projectConfig.stateDirectoryName || defaultDirectoryName(),
  ),
  simslim: parseSimSlimSettings(
    projectConfig,
    projectConfig.simslimProfile ? path.resolve(PROJECT_ROOT, projectConfig.simslimProfile) : null,
  ),
  screenshotRefreshMs: 4000,
} as const;

export function renderEnvTemplate(
  template: EnvTemplate | undefined,
  values: { environment: AppEnvironment; mode: BuildMode; port: number | "embedded" },
): Record<string, string> {
  const rendered: Record<string, string> = {};
  for (const [key, value] of Object.entries(template || {})) {
    rendered[key] = value
      .replaceAll("{environment}", values.environment)
      .replaceAll("{mode}", values.mode)
      .replaceAll("{port}", String(values.port));
  }
  return rendered;
}

/**
 * Values from the environment's `envFile` (relative to the app directory). Expo's own
 * dotenv loading is disabled for lanes, so without this the file is never read.
 */
export function envFileValues(worktreePath: string, environment: AppEnvironment): Record<string, string> {
  const envFile = projectConfig.environments[environment]?.envFile;
  if (!envFile) return {};
  const filePath = path.resolve(appPath(worktreePath), envFile);
  if (!fs.existsSync(filePath)) return {};
  const values: Record<string, string> = {};
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match) continue;
    let value = match[2];
    const quoted = value.match(/^(["'])(.*)\1$/);
    if (quoted) value = quoted[2];
    else value = value.replace(/\s+#.*$/, "");
    values[match[1]] = value;
  }
  return values;
}

/** Project-declared environment for a Metro server or embedded bundle. */
export function projectBundleEnv(values: {
  environment: AppEnvironment;
  mode: BuildMode;
  port: number | "embedded";
}): Record<string, string> {
  return {
    ...renderEnvTemplate(projectConfig.metro?.env, values),
    ...renderEnvTemplate(projectConfig.metro?.modeEnv?.[values.mode], values),
  };
}

export function getVariant(environment: AppEnvironment, mode: BuildMode): Variant {
  return VARIANTS[environment][mode];
}

export function isAppEnvironment(value: unknown): value is AppEnvironment {
  return typeof value === "string" && APP_ENVIRONMENTS.includes(value as AppEnvironment);
}

export function isBuildMode(value: unknown): value is BuildMode {
  return typeof value === "string" && BUILD_MODES.includes(value as BuildMode);
}
