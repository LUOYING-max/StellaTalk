export interface PetPoint {
  x: number;
  y: number;
}

export interface PetArea {
  width: number;
  height: number;
  size: number;
  inset: number;
  visible: boolean;
}

const finite = (value: number) =>
  Number.isFinite(value) ? Math.max(0, value) : 0;

/** Bounds belong to the message area, never the window or the composer. */
export function petArea(
  width: number,
  height: number,
  profile: "compact" | "character" = "compact",
): PetArea {
  width = finite(width);
  height = finite(height);
  // Character artwork fills about 71% of its atlas cell. Aim for a visible
  // height of 114–142 px, shrinking only when the message area needs the room.
  const baseSize = width < 360 ? 56 : width >= 720 ? 72 : 64;
  const characterSize = width < 360 ? 160 : width >= 720 ? 200 : 184;
  return {
    width,
    height,
    size:
      profile === "character"
        ? Math.min(
            characterSize,
            Math.max(0, width - 16),
            Math.max(0, height - 16),
          )
        : baseSize,
    inset: 8,
    visible: width >= 160 && height >= 160,
  };
}

export function clampPetPoint(point: PetPoint, area: PetArea): PetPoint {
  const clamp = (value: number, extent: number) => {
    const max = Math.max(0, extent - area.size - area.inset);
    const min = Math.min(area.inset, max);
    return Math.max(min, Math.min(max, finite(value)));
  };
  return { x: clamp(point.x, area.width), y: clamp(point.y, area.height) };
}

export function restingPetPoint(area: PetArea): PetPoint {
  return clampPetPoint(
    { x: area.width - area.size - 16, y: area.height - area.size - 8 },
    area,
  );
}

/** Short, infrequent walks; no physics engine or frame-by-frame JS loop. */
export function walkingPetPoint(
  point: PetPoint,
  area: PetArea,
  random: number,
): PetPoint {
  const roll = Number.isFinite(random) ? Math.max(0, Math.min(1, random)) : 0.5;
  const distance = 48 + roll * 48;
  let direction = roll < 0.5 ? -1 : 1;
  let target = clampPetPoint(
    { x: point.x + direction * distance, y: point.y },
    area,
  );
  if (Math.abs(target.x - point.x) < 20) {
    direction *= -1;
    target = clampPetPoint(
      { x: point.x + direction * distance, y: point.y },
      area,
    );
  }
  return target;
}
