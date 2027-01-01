import type { SearchedTextFeatureId, TextDraftByFeature, TextFeatureId } from "@minori/contracts";

import { ASOBI_FEATURE } from "./asobi-run.js";
import { DENWA_FEATURE } from "./denwa-run.js";
import { EHON_FEATURE } from "./ehon-run.js";
import { GEKI_FEATURE } from "./geki-run.js";
import { HATTATSU_FEATURE } from "./hattatsu-run.js";
import { HIYARI_FEATURE } from "./hiyari-run.js";
import { KOTOBA_FEATURE } from "./kotoba-run.js";
import { MAIL_FEATURE } from "./mail-run.js";
import { OTAYORI_FEATURE } from "./otayori-run.js";
import { SEISAKU_FEATURE } from "./seisaku-run.js";
import type { ProviderSearch } from "./provider.js";
import type { TextFeature } from "./text-run.js";
import { YOUROKU_FEATURE } from "./youroku-run.js";

export const TEXT_FEATURES: { readonly [Id in TextFeatureId]: TextFeature<TextDraftByFeature[Id], Id extends SearchedTextFeatureId ? ProviderSearch : null> } = {
  mail: MAIL_FEATURE,
  seisaku: SEISAKU_FEATURE,
  youroku: YOUROKU_FEATURE,
  geki: GEKI_FEATURE,
  kotoba: KOTOBA_FEATURE,
  otayori: OTAYORI_FEATURE,
  denwa: DENWA_FEATURE,
  hiyari: HIYARI_FEATURE,
  asobi: ASOBI_FEATURE,
  hattatsu: HATTATSU_FEATURE,
  ehon: EHON_FEATURE,
};
