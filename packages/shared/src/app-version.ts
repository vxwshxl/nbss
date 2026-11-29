/**
 * What a phone says it is running, as the console reads it.
 *
 * The app reports its version with its build in brackets: "1.4.0 (50)". Builds from
 * before 24 sent only the version ("1.0.0"). Test apps say what they are, since they
 * have no build of this app: "1.4.0 (Expo Go)" from Expo Go, "1.4.0 (web)" from the
 * browser preview, "(dev)" from a build without a build number; the old simulator
 * marker was "sim".
 */
export type AppVersionKind = "build" | "expo-go" | "web" | "dev" | "old" | "sim";

export type AppVersion = { version: string | null; build: number | null; kind: AppVersionKind };

export function parseAppVersion(raw: string | null | undefined): AppVersion {
  const v = (raw ?? "").trim();
  if (v === "sim") return { version: null, build: null, kind: "sim" };
  const m = /^(.*?)\s*\(([^)]+)\)\s*$/.exec(v);
  const version = (m ? m[1]!.trim() : v) || null;
  const tag = m?.[2]?.trim() ?? null;
  if (tag && /^\d+$/.test(tag)) {
    const build = Number(tag);
    // Absurd build numbers came from simulators reporting their own.
    return { version, build, kind: build > 100_000 ? "sim" : "build" };
  }
  if (tag && /expo\s*go/i.test(tag)) return { version, build: null, kind: "expo-go" };
  if (tag && /^web$/i.test(tag)) return { version, build: null, kind: "web" };
  if (tag && /^dev$/i.test(tag)) return { version, build: null, kind: "dev" };
  return { version, build: null, kind: "old" };
}

/** "app 1.4.0 · build 50", "app 1.4.0 · Expo Go", "app 1.0.0 · build 23 or older". */
export function appVersionLabel(raw: string | null | undefined): string {
  const { version, build, kind } = parseAppVersion(raw);
  const app = `app ${version ?? "?"}`;
  switch (kind) {
    case "build":
      return `${app} · build ${build}`;
    case "expo-go":
      return `${app} · Expo Go (testing)`;
    case "web":
      return `${app} · browser preview`;
    case "dev":
      return `${app} · development build`;
    case "sim":
      return "simulator (testing)";
    default:
      return `${app} · build 23 or older`;
  }
}

/** A developer's test app (Expo Go, the browser preview, a simulator), not a staff phone. */
export function isTestApp(raw: string | null | undefined): boolean {
  const k = parseAppVersion(raw).kind;
  return k === "expo-go" || k === "web" || k === "dev" || k === "sim";
}
