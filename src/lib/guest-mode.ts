export const guestCookie = "journal_local_mode";

/** This launch preference contains no account identifier or library data. */
export function preferGuest(enabled: boolean) {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = guestCookie + "=" + (enabled ? "1" : "") +
    "; Path=/library; SameSite=Lax; Max-Age=" + (enabled ? 31536000 : 0) + secure;
}

export function leaveGuest() {
  preferGuest(false);
  window.location.replace("/library");
}
