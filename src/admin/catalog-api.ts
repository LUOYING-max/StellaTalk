import { withAdminSession } from "./session";
import type { CatalogKind } from "../core/catalog";
import type { PersonalityPreset } from "../data/personalities";
import type { CustomTheme } from "../core/themes";

export interface CatalogItem {
  id: string;
  kind: CatalogKind;
  name: string;
  status: "draft" | "published" | "withdrawn";
  revision: number;
  builtin: boolean;
  available: boolean;
  payload: PersonalityPreset | CustomTheme;
  updatedAt: string | null;
}
export const catalogApi = {
  list(kind: CatalogKind, signal?: AbortSignal) {
    return withAdminSession<CatalogItem[]>(`/admin/catalog/${kind}`, {
      signal,
    });
  },
  save(
    kind: CatalogKind,
    payload: CatalogItem["payload"],
    item?: CatalogItem,
    signal?: AbortSignal,
  ) {
    return withAdminSession<CatalogItem>(
      `/admin/catalog/${kind}${item ? `/${encodeURIComponent(item.id)}` : ""}`,
      {
        method: item ? "PUT" : "POST",
        body: JSON.stringify({
          payload,
          ...(item ? { revision: item.revision } : {}),
        }),
        signal,
      },
    );
  },
  action(
    item: CatalogItem,
    action: "publish" | "withdraw" | "delete",
    signal?: AbortSignal,
  ) {
    const base = `/admin/catalog/${item.kind}/${encodeURIComponent(item.id)}`;
    return withAdminSession<CatalogItem | undefined>(
      action === "delete"
        ? `${base}?revision=${item.revision}`
        : `${base}/${action}`,
      {
        method: action === "delete" ? "DELETE" : "POST",
        ...(action === "delete"
          ? {}
          : { body: JSON.stringify({ revision: item.revision }) }),
        signal,
      },
    );
  },
};
