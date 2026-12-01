/**
 * Small pure helpers for the updater, kept apart from Electron so they can be
 * tested.
 *
 * Why macOS is handled differently: automatic updates on macOS go through
 * Squirrel.Mac, which refuses an update whose code signature does not pass
 * validation. These builds are not code-signed (there is no Apple Developer
 * certificate), so the download succeeds and the install then fails with
 * "did not pass validation". Rather than offer an install that cannot work,
 * on macOS the app says a new version exists and opens its download page.
 */

const RELEASES = "https://github.com/userisaziz/google-maps-leads-scraper/releases";

/** The page for one release, or the latest release when the version is missing or odd. */
export function releasePageUrl(version?: string): string {
  const v = (version ?? "").trim().replace(/^v/i, "");
  return /^\d+\.\d+\.\d+(?:[-+.][\w.-]+)?$/.test(v)
    ? `${RELEASES}/tag/v${v}`
    : `${RELEASES}/latest`;
}

/** True when updates must be installed by hand (unsigned macOS builds). */
export function needsManualInstall(platform: string): boolean {
  return platform === "darwin";
}

/** macOS's refusal to install an unsigned update. */
export function isSignatureError(message: string): boolean {
  return /code signature|did not pass validation|code has no resources/i.test(message);
}

/** The error text to show: plain words for the signature failure, the original otherwise. */
export function friendlyUpdateError(message: string): string {
  return isSignatureError(message)
    ? "A new version was found, but macOS cannot install it automatically because this app is not code-signed. Download it and replace the app."
    : message;
}
