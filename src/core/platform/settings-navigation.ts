import type { RouteLocationNormalizedLoaded } from "vue-router";

/** Settings screens have a fixed parent, including when opened directly. */
export function settingsParentPath(
  route: Pick<RouteLocationNormalizedLoaded, "path" | "query">,
): string | undefined {
  if (route.path === "/settings/about") return "/settings/data";
  if (route.path === "/chats/official-feedback") return "/settings/data";
  if (route.path !== "/settings/data") return;
  if (route.query.section === "background")
    return "/settings/data?section=chat";
  if (
    ["appearance", "chat", "backup", "diagnostics", "privacy"].includes(
      String(route.query.section ?? ""),
    )
  )
    return "/settings/data";
}
