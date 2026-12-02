export async function resolve(specifier, context, nextResolve) {
  if (specifier.endsWith(".css")) return { url: "data:text/javascript,export{}", shortCircuit: true };
  return nextResolve(specifier, context);
}
