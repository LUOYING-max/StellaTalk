export interface AvatarCrop {
  zoom: number;
  x: number;
  y: number;
}

export const DEFAULT_AVATAR_CROP: AvatarCrop = { zoom: 1, x: 0.5, y: 0.5 };

function clamp(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
}

/** Position is a fraction of the available movement; the selected area stays inside the image. */
export function avatarCropRect(
  width: number,
  height: number,
  crop: AvatarCrop = DEFAULT_AVATAR_CROP,
) {
  const side = Math.min(width, height) / clamp(crop.zoom, 1, 4);
  return {
    x: (width - side) * clamp(crop.x, 0, 1),
    y: (height - side) * clamp(crop.y, 0, 1),
    side,
  };
}
