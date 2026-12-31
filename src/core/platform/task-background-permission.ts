import { ensureNativeTaskPermission } from "./native-tasks";

/** Activation needs native alarms and notifications, never an idle foreground service. */
export function ensureTaskBackgroundPermission(
  isCurrent: () => boolean,
): Promise<boolean> {
  return ensureNativeTaskPermission(isCurrent);
}
