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
export function petArea(width: number, height: number): PetArea {
  width = finite(width);
  height = finite(height);
  return {
    width,
    height,
    size: width < 360 ? 56 : width >= 720 ? 72 : 64,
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
