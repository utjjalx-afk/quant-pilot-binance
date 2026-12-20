export const SOCIAL = {
  youtube: { label: "", url: "" },
  instagram: { label: "", url: "", appUrl: "" },
  brand: "QUANT PILOT",
  creator: "Binance Quant Desk",
} as const;

export const SUPPORT_SEEN_KEY = "qp_support_seen";
export const SOCIAL_TOAST_KEY = "qp_social_toast_seen";

export function openSocial(_kind: "youtube" | "instagram"): void {
  // Social links removed
}

export function safeStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}
