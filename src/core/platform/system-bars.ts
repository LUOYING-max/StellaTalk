import { Capacitor, registerPlugin } from "@capacitor/core";
import type { AppTheme } from "../../data/models";

interface SystemBarsStyle {
  backgroundColor: string;
  darkIcons: boolean;
}

const nativeSystemBars = registerPlugin<{
  setStyle(options: SystemBarsStyle): Promise<void>;
}>("SystemBars");

export function syncSystemBars(
  theme: Exclude<AppTheme, "system">,
  authenticationPage = false,
): void {
  // Authentication has its own light surface even when the workspace is dark.
  const backgroundColor = authenticationPage
    ? "#ffffff"
    : getComputedStyle(document.documentElement)
        .getPropertyValue("--bg")
        .trim() || "#ffffff";
  document
    .querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    ?.setAttribute("content", backgroundColor);

  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android")
    return;
  void nativeSystemBars
    .setStyle({
      backgroundColor,
      darkIcons: authenticationPage || (theme !== "dark" && theme !== "starry"),
    })
    // Older installed shells may not have this plugin until the next APK update.
    .catch(() => {});
}
