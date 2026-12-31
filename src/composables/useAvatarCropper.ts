import { onBeforeUnmount, shallowRef } from "vue";
import type { AvatarCrop } from "../core/media/avatar-crop";

class AvatarCropCancelled extends Error {
  constructor() {
    super("已取消头像裁剪");
  }
}

export function isAvatarCropCancelled(cause: unknown): boolean {
  return cause instanceof AvatarCropCancelled;
}

export function useAvatarCropper() {
  const avatarCropImage = shallowRef<HTMLImageElement>();
  let finish: ((crop: AvatarCrop) => void) | undefined;
  let reject: ((cause: Error) => void) | undefined;
  let alive = true;

  function cancelAvatarCrop() {
    const cancel = reject;
    finish = reject = undefined;
    avatarCropImage.value = undefined;
    cancel?.(new AvatarCropCancelled());
  }

  function confirmAvatarCrop(crop: AvatarCrop) {
    const confirm = finish;
    finish = reject = undefined;
    avatarCropImage.value = undefined;
    confirm?.(crop);
  }

  function selectAvatarCrop(
    image: HTMLImageElement,
    current = () => true,
  ): Promise<AvatarCrop> {
    if (!alive || !current()) return Promise.reject(new AvatarCropCancelled());
    cancelAvatarCrop();
    avatarCropImage.value = image;
    return new Promise((resolve, failure) => {
      finish = resolve;
      reject = failure;
    });
  }

  onBeforeUnmount(() => {
    alive = false;
    cancelAvatarCrop();
  });
  return {
    avatarCropImage,
    selectAvatarCrop,
    cancelAvatarCrop,
    confirmAvatarCrop,
  };
}
