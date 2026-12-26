export function androidVersion(agent: string) {
  return /\bBangumiJournalAndroid\/(\d+\.\d+(?:\.\d+)?)(?:\s|$)/.exec(agent)?.[1] ?? null;
}
export function newerVersion(current: string, offered: string) {
  if (![current, offered].every((v) => /^\d{1,6}\.\d{1,6}(?:\.\d{1,6})?$/.test(v))) return false;
  const a = current.split(".").map(Number),
    b = offered.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (b[i] ?? 0) > (a[i] ?? 0);
  return false;
}
export function apkUrl(current: string) {
  // 1.0 and 1.1 only accept backup downloads on the app host. Use their external browser path.
  const path = "/downloads/bangumi-journal-android.apk";
  return newerVersion(current, "1.2.0")
    ? "https://raw.githubusercontent.com/kukrubn/bangumi-journal-render-d6e26744/main/public" + path
    : path;
}
