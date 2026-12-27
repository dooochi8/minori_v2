import { fillCircle, fillEllipse } from "./canvas";
import type { Circle } from "./geometry";
import { clamp01, type SeededRandom } from "./math";
import { leafColor, mixColors, NIGHT, rgba, type Rgb } from "./palette";

export type TreeRow = "horizon" | "back" | "far" | "mid" | "near";

export type OrchardDot = { readonly x: number; readonly y: number; readonly radius: number; readonly twinkle: number };

type Limb = {
  readonly startX: number;
  readonly startY: number;
  readonly bendX: number;
  readonly bendY: number;
  readonly endX: number;
  readonly endY: number;
  readonly startWidth: number;
  readonly endWidth: number;
};

type Leaf = {
  readonly x: number;
  readonly y: number;
  readonly length: number;
  readonly rotation: number;
  readonly brightness: number;
  readonly inFront: boolean;
};

export type Tree = {
  readonly x: number;
  readonly baseY: number;
  readonly radius: number;
  readonly row: TreeRow;
  readonly haze: number;
  readonly branches: readonly Limb[];
  readonly twigs: readonly Limb[];
  readonly clusters: readonly Circle[];
  readonly leaves: readonly Leaf[];
  readonly dots: readonly OrchardDot[];
};

type Crown = { readonly x: number; readonly y: number; readonly radiusX: number; readonly radiusY: number };

type CountRange = { readonly least: number; readonly extra: number };

type RowSpec = {
  readonly row: TreeRow;
  readonly baseY: number;
  readonly size: number;
  readonly haze: number;
  readonly leafLength: number;
  readonly leavesPerCluster: number;
  readonly limbs: CountRange;
  readonly clusters: CountRange;
  readonly edgeClusters: number;
  readonly dots: CountRange;
  readonly positions: (random: SeededRandom, density: number) => readonly number[];
};

const LIGHT_FROM = { x: -0.6, y: -0.8 } as const;
const MIN_DENSITY = 0.25;
const TREE_UNIT = 0.1;

function spread(from: number, to: number, step: number, jitter: number) {
  return (random: SeededRandom, density: number): readonly number[] => {
    const positions: number[] = [];
    for (let position = from; position <= to; position += step * density) {
      positions.push(position + (random() - 0.5) * jitter * density);
    }
    return positions;
  };
}

function framingEdges(_random: SeededRandom, density: number): readonly number[] {
  return density < 0.8 ? [0.03, 0.17, 0.83, 0.97] : [0.03, 0.97];
}

const NONE: CountRange = { least: 0, extra: 0 };
const LEAFY = { limbs: { least: 3, extra: 2 }, clusters: { least: 10, extra: 4 }, edgeClusters: 5, dots: { least: 5, extra: 3 } } as const;
const SILHOUETTE = { limbs: NONE, clusters: { least: 3, extra: 2 }, edgeClusters: 0, dots: NONE } as const;

const ROWS_BACK_TO_FRONT: readonly RowSpec[] = [
  { row: "horizon", baseY: 0.585, size: 0.2, haze: 0.7, leafLength: 0.3, leavesPerCluster: 7, ...SILHOUETTE, positions: spread(-0.03, 1.03, 0.042, 0.02) },
  { row: "back", baseY: 0.607, size: 0.3, haze: 0.6, leafLength: 0.16, leavesPerCluster: 20, ...LEAFY, positions: spread(0, 1, 0.075, 0.03) },
  { row: "far", baseY: 0.64, size: 0.42, haze: 0.48, leafLength: 0.13, leavesPerCluster: 30, ...LEAFY, positions: spread(-0.04, 1.04, 0.1, 0.04) },
  { row: "mid", baseY: 0.76, size: 0.72, haze: 0.22, leafLength: 0.095, leavesPerCluster: 55, ...LEAFY, positions: spread(0.02, 0.98, 0.19, 0.06) },
  { row: "near", baseY: 1, size: 1.3, haze: 0.03, leafLength: 0.075, leavesPerCluster: 85, ...LEAFY, dots: { least: 7, extra: 0 }, positions: framingEdges },
];

function pickCount({ least, extra }: CountRange, random: SeededRandom): number {
  return extra === 0 ? least : least + Math.floor(random() * extra);
}

type Trunk = { readonly x: number; readonly baseY: number; readonly height: number; readonly lean: number };

function growLimbs(trunk: Trunk, crown: Crown, radius: number, count: CountRange, random: SeededRandom) {
  const { x, baseY, lean } = trunk;
  const forkX = x + lean * 0.5;
  const forkY = baseY - trunk.height;
  const trunkWidth = radius * 0.15;
  const branches: Limb[] = [{
    startX: x, startY: baseY,
    bendX: x - lean * 0.2, bendY: baseY - trunk.height * 0.5,
    endX: forkX, endY: forkY,
    startWidth: trunkWidth * 1.25, endWidth: trunkWidth * 0.85,
  }];
  const twigs: Limb[] = [];
  const limbCount = pickCount(count, random);
  for (let index = 0; index < limbCount; index += 1) {
    const angle = -1.05 + (2.1 * (index + 0.5)) / limbCount + (random() - 0.5) * 0.35;
    const reach = 0.7 + 0.25 * random();
    const endX = crown.x + Math.sin(angle) * crown.radiusX * reach;
    const endY = crown.y - Math.cos(angle) * crown.radiusY * reach * 0.75 + crown.radiusY * 0.15;
    branches.push({
      startX: forkX, startY: forkY,
      bendX: forkX + (endX - forkX) * 0.45 + Math.sin(angle) * radius * 0.12, bendY: forkY + (endY - forkY) * 0.6,
      endX, endY,
      startWidth: trunkWidth * 0.65, endWidth: trunkWidth * 0.18,
    });
    for (const [along, turn] of [[0.55, -0.55], [0.75, 0.55]] as const) {
      const startX = forkX + (endX - forkX) * along;
      const startY = forkY + (endY - forkY) * along;
      const twigAngle = angle + turn + (random() - 0.5) * 0.3;
      const length = radius * (0.3 + 0.2 * random());
      twigs.push({
        startX, startY,
        bendX: startX + Math.sin(twigAngle) * length * 0.5, bendY: startY - Math.cos(twigAngle) * length * 0.6,
        endX: startX + Math.sin(twigAngle) * length, endY: startY - Math.cos(twigAngle) * length * 0.85,
        startWidth: trunkWidth * 0.22, endWidth: trunkWidth * 0.06,
      });
    }
  }
  return { branches, twigs };
}

function growClusters(crown: Crown, radius: number, spec: RowSpec, random: SeededRandom): readonly Circle[] {
  const clusters: Circle[] = [];
  const innerCount = pickCount(spec.clusters, random);
  for (let index = 0; index < innerCount; index += 1) {
    const angle = random() * Math.PI * 2;
    const distance = Math.sqrt(random()) * 0.62;
    clusters.push({
      x: crown.x + Math.cos(angle) * distance * crown.radiusX,
      y: crown.y + Math.sin(angle) * distance * crown.radiusY,
      radius: radius * (0.3 + 0.16 * random()),
    });
  }
  for (let index = 0; index < spec.edgeClusters; index += 1) {
    const angle = -Math.PI * (0.05 + 0.9 * (index / 4)) + (random() - 0.5) * 0.3;
    clusters.push({
      x: crown.x + Math.cos(angle) * crown.radiusX * 0.72,
      y: crown.y + Math.sin(angle) * crown.radiusY * 0.72,
      radius: radius * (0.26 + 0.1 * random()),
    });
  }
  return clusters;
}

function growLeaves(clusters: readonly Circle[], crown: Crown, radius: number, spec: RowSpec, random: SeededRandom): readonly Leaf[] {
  const leaves: Leaf[] = [];
  for (const cluster of clusters) {
    for (let index = 0; index < spec.leavesPerCluster; index += 1) {
      const angle = random() * Math.PI * 2;
      const distance = Math.sqrt(random()) * cluster.radius;
      const x = cluster.x + Math.cos(angle) * distance;
      const y = cluster.y + Math.sin(angle) * distance;
      const crownLight = ((x - crown.x) / crown.radiusX) * LIGHT_FROM.x + ((y - crown.y) / crown.radiusY) * LIGHT_FROM.y;
      const clusterLight = ((x - cluster.x) / cluster.radius) * LIGHT_FROM.x + ((y - cluster.y) / cluster.radius) * LIGHT_FROM.y;
      const brightness = clamp01(0.5 + 0.3 * crownLight + 0.3 * clusterLight + (random() - 0.5) * 0.24);
      leaves.push({
        x,
        y,
        length: radius * spec.leafLength * (0.75 + 0.5 * random()),
        rotation: random() * Math.PI,
        brightness,
        inFront: brightness > 0.55 && random() < 0.14,
      });
    }
  }
  return leaves.sort((first, second) => first.brightness - second.brightness);
}

function growDots(crown: Crown, radius: number, range: CountRange, random: SeededRandom): readonly OrchardDot[] {
  const dots: OrchardDot[] = [];
  const count = pickCount(range, random);
  for (let index = 0; index < count; index += 1) {
    const angle = Math.PI * (-0.15 + 1.3 * random());
    const distance = 0.45 + 0.4 * random();
    dots.push({
      x: crown.x + Math.cos(angle) * crown.radiusX * distance * 0.95,
      y: crown.y + Math.sin(angle) * crown.radiusY * distance * 0.8 - crown.radiusY * 0.05,
      radius: radius * 0.075,
      twinkle: random() * Math.PI * 2,
    });
  }
  return dots;
}

function growTree(x: number, baseY: number, radius: number, spec: RowSpec, random: SeededRandom): Tree {
  const radiusX = radius * (1 + 0.15 * random());
  const radiusY = radius * (0.74 + 0.1 * random());
  const lean = (random() - 0.5) * radius * 0.25;
  const trunkHeight = radius * (0.62 + 0.15 * random());
  const crown: Crown = { x: x + lean, y: baseY - trunkHeight - radiusY * 0.62, radiusX, radiusY };
  const { branches, twigs } = growLimbs({ x, baseY, height: trunkHeight, lean }, crown, radius, spec.limbs, random);
  const clusters = growClusters(crown, radius, spec, random);
  const leaves = growLeaves(clusters, crown, radius, spec, random);
  const dots = growDots(crown, radius, spec.dots, random);
  return { x, baseY, radius, row: spec.row, haze: spec.haze, branches, twigs, clusters, leaves, dots };
}

export function growOrchard(width: number, height: number, random: SeededRandom): readonly Tree[] {
  const unit = Math.min(width, height) * TREE_UNIT;
  const density = Math.min(1, Math.max(MIN_DENSITY, height / width));
  return ROWS_BACK_TO_FRONT.flatMap((spec) =>
    spec.positions(random, density).map((position) =>
      growTree(position * width, spec.baseY * height, unit * spec.size * (0.85 + 0.3 * random()), spec, random)));
}

const LIMB_SEGMENTS = 8;

function strokeLimb(context: CanvasRenderingContext2D, limb: Limb, color: string, widthScale: number, offsetX: number): void {
  const pointAt = (along: number) => {
    const rest = 1 - along;
    return {
      x: rest * rest * limb.startX + 2 * rest * along * limb.bendX + along * along * limb.endX,
      y: rest * rest * limb.startY + 2 * rest * along * limb.bendY + along * along * limb.endY,
    };
  };
  context.lineCap = "round";
  context.strokeStyle = color;
  let previous = pointAt(0);
  for (let index = 1; index <= LIMB_SEGMENTS; index += 1) {
    const along = index / LIMB_SEGMENTS;
    const next = pointAt(along);
    const width = limb.startWidth + (limb.endWidth - limb.startWidth) * along;
    context.lineWidth = Math.max(0.4, width * widthScale);
    context.beginPath();
    context.moveTo(previous.x + offsetX * width, previous.y);
    context.lineTo(next.x + offsetX * width, next.y);
    context.stroke();
    previous = next;
  }
}

function paintDot(context: CanvasRenderingContext2D, dot: OrchardDot, hazed: (color: Rgb) => Rgb): void {
  const body = hazed(NIGHT.fruit);
  const gradient = context.createRadialGradient(dot.x - dot.radius * 0.35, dot.y - dot.radius * 0.4, dot.radius * 0.1, dot.x, dot.y, dot.radius);
  gradient.addColorStop(0, rgba(hazed(NIGHT.fruitShine)));
  gradient.addColorStop(0.45, rgba(body));
  gradient.addColorStop(1, rgba(mixColors(body, NIGHT.fruitShade, 0.35)));
  context.fillStyle = gradient;
  fillCircle(context, dot.x, dot.y, dot.radius);
}

const SHADOW_ALPHA = 0.35;
const TWIGS_AFTER_LEAVES = 0.35;

export function paintTree(context: CanvasRenderingContext2D, tree: Tree, pickedDots: ReadonlySet<OrchardDot>): void {
  const hazed = (color: Rgb) => mixColors(color, NIGHT.haze, tree.haze);
  const hazedLeaf = (brightness: number) => rgba(hazed(leafColor(brightness)));
  const paintLimbs = (limbs: readonly Limb[]) => {
    for (const limb of limbs) {
      strokeLimb(context, limb, rgba(hazed(NIGHT.barkShade)), 1, 0);
      strokeLimb(context, limb, rgba(hazed(NIGHT.barkLit)), 0.4, -0.22);
    }
  };
  const paintLeaf = (leaf: Leaf) => {
    context.fillStyle = hazedLeaf(leaf.brightness);
    fillEllipse(context, leaf.x, leaf.y, leaf.length, leaf.length * 0.48, leaf.rotation);
  };

  context.fillStyle = rgba(NIGHT.shadow, SHADOW_ALPHA * (1 - tree.haze));
  fillEllipse(context, tree.x + tree.radius * 0.3, tree.baseY, tree.radius * 0.95, tree.radius * 0.16);
  paintLimbs(tree.branches);
  context.fillStyle = hazedLeaf(0.1);
  for (const cluster of tree.clusters) fillCircle(context, cluster.x, cluster.y + cluster.radius * 0.08, cluster.radius * 0.72);

  if (tree.row === "horizon") {
    for (const cluster of tree.clusters) {
      context.fillStyle = hazedLeaf(0.42);
      fillCircle(context, cluster.x, cluster.y, cluster.radius);
      context.fillStyle = hazedLeaf(0.75);
      fillCircle(context, cluster.x - cluster.radius * 0.25, cluster.y - cluster.radius * 0.3, cluster.radius * 0.6);
    }
    return;
  }

  const twigsAt = Math.floor(tree.leaves.length * TWIGS_AFTER_LEAVES);
  tree.leaves.forEach((leaf, index) => {
    if (index === twigsAt) paintLimbs(tree.twigs);
    if (!leaf.inFront) paintLeaf(leaf);
  });
  for (const dot of tree.dots) if (!pickedDots.has(dot)) paintDot(context, dot, hazed);
  for (const leaf of tree.leaves) if (leaf.inFront) paintLeaf(leaf);
}
