const RADII = Object.freeze({ arc: [2], ellipse: [2, 3], createRadialGradient: [2, 5] });
const LEAST_ARGUMENTS = Object.freeze({ arc: 5, ellipse: 7, createLinearGradient: 4, createRadialGradient: 6, drawImage: 5, fillRect: 4, clearRect: 4, moveTo: 2, lineTo: 2, quadraticCurveTo: 4, setTransform: 6 });
const DRAWN_IMAGE_SIZE = Object.freeze({ 5: [3, 4], 9: [7, 8] });

function assertDrawable(name, args) {
  if (args.some((value) => value === undefined || value === null)) throw new Error(`${name} に値のない引数`);
  if (args.length < (LEAST_ARGUMENTS[name] ?? 0)) throw new Error(`${name} の引数が足りない: ${args.length}`);
  const numbers = args.filter((value) => typeof value === "number");
  if (!numbers.every(Number.isFinite)) throw new Error(`${name} に有限でない値: ${JSON.stringify(args)}`);
  for (const index of RADII[name] ?? []) {
    if (args[index] < 0) throw new Error(`${name} に負の半径: ${args[index]}`);
  }
  if (name !== "drawImage") return;
  const [source] = args;
  if (source.width === 0 || source.height === 0) throw new Error("drawImage に大きさのない画像");
  for (const index of DRAWN_IMAGE_SIZE[args.length] ?? []) {
    if (args[index] < 0) throw new Error(`drawImage に負の大きさ: ${args[index]}`);
  }
}

function recordingContext(canvas) {
  const calls = [];
  const saved = [];
  const state = { globalAlpha: 1, globalCompositeOperation: "source-over" };
  return new Proxy(state, {
    get(target, name) {
      if (name === "calls") return calls;
      if (name === "canvas") return canvas;
      if (name === "save") return () => { saved.push({ ...target }); };
      if (name === "restore") return () => { Object.assign(target, saved.pop()); };
      if (name in target) return target[name];
      return (...args) => {
        assertDrawable(String(name), args);
        calls.push({ name, args, globalAlpha: target.globalAlpha, blend: target.globalCompositeOperation });
        return { addColorStop(offset) { if (!(offset >= 0 && offset <= 1)) throw new Error(`色の位置が範囲外: ${offset}`); } };
      };
    },
    set(target, name, value) {
      if (name === "globalAlpha" && !(value >= 0 && value <= 1)) throw new Error(`透明度が範囲外: ${value}`);
      if (name === "lineWidth" && !(value > 0)) throw new Error(`線の太さが正でない: ${value}`);
      target[name] = value;
      return true;
    },
  });
}

export function attachRecordingContext(element, size = {}) {
  const context = recordingContext(element);
  return Object.assign(element, { width: 300, height: 150, ...size, getContext: () => context });
}
