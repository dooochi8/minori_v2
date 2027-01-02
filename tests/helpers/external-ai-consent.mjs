const { createElement } = await import("../../apps/client/node_modules/react/index.js");
const { ExternalAiConsentStandingContext } = await import("../../apps/client/dist/types/app/consent/external-ai-standing.js");

export const withExternalAiConsent = (Screen, standing = "granted") => () =>
  createElement(ExternalAiConsentStandingContext, { value: standing }, createElement(Screen));
