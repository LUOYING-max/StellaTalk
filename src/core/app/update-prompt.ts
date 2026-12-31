import { ref } from "vue";
import type { UpdateCheck } from "./update";

/**
 * Reuse the global update card when the settings page finds a release.
 * The root component consumes the request and clears it.
 */
export const requestedUpdate = ref<UpdateCheck | null>(null);
