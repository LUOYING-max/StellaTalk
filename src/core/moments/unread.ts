import { computed, reactive } from "vue";
import { activeAccountId } from "../../data/db";
import { authState } from "../auth/session";
import type { MomentNotification } from "./types";

type Owner = { userId: string; token: string };
const state = reactive({
  userId: "",
  token: "",
  posts: {} as Record<string, string>,
});
let revision = 0;
const confirmedReads = new Map<string, number>();

function current(owner: Owner) {
  return (
    authState.status === "authenticated" &&
    authState.user?.id === owner.userId &&
    authState.accessToken === owner.token &&
    activeAccountId() === owner.userId
  );
}
function own(owner: Owner) {
  if (!current(owner)) return false;
  if (state.userId !== owner.userId || state.token !== owner.token) {
    resetMomentUnread();
    state.userId = owner.userId;
    state.token = owner.token;
  }
  return true;
}
export function resetMomentUnread() {
  state.userId = "";
  state.token = "";
  state.posts = {};
  confirmedReads.clear();
  revision++;
}
export function momentUnreadRevision() {
  return revision;
}
/** Use the existing notification poll; avatars never issue their own requests. */
export function replaceMomentUnread(
  owner: Owner,
  notices: MomentNotification[],
  requestedAt = revision,
) {
  if (!own(owner)) return;
  const unread = new Set(
    notices.filter((item) => item.readAt === null).map((item) => item.postId),
  );
  state.posts = Object.fromEntries(
    notices
      .filter(
        (item) => unread.has(item.postId) && !confirmedReads.has(item.postId),
      )
      .map((item) => [item.postId, item.personaId]),
  );
  // Keep receipts newer than this request, including reads whose old response
  // is still in flight. Drop them once a later server snapshot acknowledges them.
  for (const [postId, readAt] of confirmedReads)
    if (readAt <= requestedAt && !unread.has(postId))
      confirmedReads.delete(postId);
}
export function confirmMomentRead(owner: Owner, postId: string) {
  if (!own(owner)) return;
  confirmedReads.set(postId, ++revision);
  if (Object.hasOwn(state.posts, postId)) {
    const remaining = { ...state.posts };
    delete remaining[postId];
    state.posts = remaining;
  }
}
export const unreadMomentCount = computed(() =>
  current({ userId: state.userId, token: state.token })
    ? Object.keys(state.posts).length
    : 0,
);
export function hasUnreadMoments(personaId: string | undefined) {
  return (
    !!personaId &&
    unreadMomentCount.value > 0 &&
    Object.values(state.posts).includes(personaId)
  );
}
