import { progressBetween } from "./math";

export type Point = { readonly x: number; readonly y: number };
export type Circle = Point & { readonly radius: number };
export type Viewport = { readonly width: number; readonly height: number };

type Lens = { readonly center: Point; readonly halfLength: number; readonly halfWidth: number };

function overlapDepth(first: Circle, second: Circle): number {
  return first.radius + second.radius - Math.hypot(second.x - first.x, second.y - first.y);
}

export function overlapProgress(first: Circle, second: Circle, firstHome: Circle, secondHome: Circle): number {
  return progressBetween(overlapDepth(first, second), 0, overlapDepth(firstHome, secondHome));
}

export function lensBetween(first: Circle, second: Circle): Lens | null {
  const depth = overlapDepth(first, second);
  if (depth <= 0) return null;
  const distance = Math.hypot(second.x - first.x, second.y - first.y);
  if (distance <= Math.abs(first.radius - second.radius) || distance === 0) {
    const { x, y, radius } = first.radius < second.radius ? first : second;
    return { center: { x, y }, halfLength: radius, halfWidth: radius };
  }
  const halfWidth = depth / 2;
  const along = (first.radius - halfWidth) / distance;
  const chordDistance = (distance ** 2 + first.radius ** 2 - second.radius ** 2) / (2 * distance);
  return {
    center: { x: first.x + (second.x - first.x) * along, y: first.y + (second.y - first.y) * along },
    halfLength: Math.sqrt(Math.max(0, first.radius ** 2 - chordDistance ** 2)),
    halfWidth,
  };
}
