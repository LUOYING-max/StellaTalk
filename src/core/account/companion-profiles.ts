import {
  authState,
  authenticatedAccountRequest,
  AuthApiError,
} from "../auth/session";

export interface CompanionProfile {
  id: string;
  displayName: string;
  avatar: string | null;
  createdAt: string;
  updatedAt: string;
}

function accountAvailable() {
  return authState.status === "authenticated" && !!authState.user?.id;
}

function profilePath(id: string) {
  if (
    !id ||
    Array.from(id).length > 200 ||
    id === "." ||
    id === ".." ||
    /[\s\p{Z}\p{Cc}\p{Cf}\p{Cs}/\\%?#]/u.test(id)
  )
    throw new AuthApiError("伙伴标识无效，请重新创建伙伴。", "VALIDATION");
  return `/me/companions/${encodeURIComponent(id)}`;
}

/** Only appearance is uploaded. Prompts, memories, connection IDs and keys stay local. */
export async function saveCompanionProfile(input: {
  id: string;
  name: string;
  avatar: string;
}): Promise<void> {
  if (!accountAvailable()) return;
  const result = await authenticatedAccountRequest<CompanionProfile>(
    profilePath(input.id),
    {
      method: "PUT",
      body: JSON.stringify({
        displayName: input.name.trim(),
        avatar: input.avatar,
      }),
    },
  );
  if (!result.data)
    throw new AuthApiError("伙伴资料尚未保存，请重试。", "INVALID_RESPONSE");
}

export async function deleteCompanionProfile(id: string): Promise<void> {
  if (!accountAvailable()) return;
  await authenticatedAccountRequest<void>(profilePath(id), {
    method: "DELETE",
  });
}

export async function listCompanionProfiles(): Promise<CompanionProfile[]> {
  if (!accountAvailable()) return [];
  const result = await authenticatedAccountRequest<CompanionProfile[]>(
    "/me/companions",
    { method: "GET" },
  );
  if (!Array.isArray(result.data))
    throw new AuthApiError("伙伴资料返回格式无效。", "INVALID_RESPONSE");
  return result.data;
}
