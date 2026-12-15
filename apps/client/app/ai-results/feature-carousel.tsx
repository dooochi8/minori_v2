import { useId, useRef } from "react";
import { motion, MotionConfig, useMotionValueEvent, useReducedMotion, useScroll, useTransform } from "motion/react";

import { AI_APPS } from "../app-shell-model";
import { featureLabel } from "./components";
import { AI_RUN_FEATURE_IDS, type AiRunFeatureId } from "./model";
import "./feature-carousel.css";

export const FEATURE_CAROUSEL_COLLAPSE_DISTANCE_PX = 96;

const ALL_FEATURES = { value: "all", label: "すべて", mark: "★" } as const;

const FEATURE_OPTIONS = [
  ALL_FEATURES,
  ...AI_RUN_FEATURE_IDS.map((id) => ({
    value: id,
    label: featureLabel(id),
    mark: AI_APPS.find((app) => app.id === id)?.mark ?? "・",
  })),
];

export function collapseProgress(naturalTop: number, stickyTop: number): number {
  const progress = (stickyTop - naturalTop) / FEATURE_CAROUSEL_COLLAPSE_DISTANCE_PX;
  return Math.min(1, Math.max(0, progress));
}

function useCollapseProgress(enabled: boolean) {
  const origin = useRef<HTMLSpanElement>(null);
  const carousel = useRef<HTMLDivElement>(null);
  const { scrollY } = useScroll();
  const collapse = useTransform(scrollY, () => {
    if (origin.current === null || carousel.current === null) return 0;
    const stickyTop = Number.parseFloat(getComputedStyle(carousel.current).top);
    return collapseProgress(origin.current.getBoundingClientRect().top, Number.isFinite(stickyTop) ? stickyTop : 0);
  });
  useMotionValueEvent(collapse, "change", (value) => {
    const element = carousel.current;
    if (element === null) return;
    element.style.setProperty("--collapse", enabled ? String(value) : "");
    element.dataset["stuck"] = value > 0 ? "true" : "false";
  });
  return { origin, carousel };
}

export function FeatureCarousel({
  selected,
  onSelect,
}: {
  readonly selected: AiRunFeatureId | null;
  readonly onSelect: (value: string) => void;
}) {
  const legendId = useId();
  const reduced = useReducedMotion() ?? false;
  const { origin, carousel } = useCollapseProgress(!reduced);
  const current = selected ?? ALL_FEATURES.value;

  return (
    <MotionConfig reducedMotion="user">
      <span ref={origin} className="feature-carousel__origin" aria-hidden="true" />
      <div ref={carousel} className="feature-carousel">
        <fieldset className="feature-carousel__band" aria-labelledby={legendId}>
          <legend id={legendId} className="sr-only">AI App で絞り込む</legend>
          <div className="feature-carousel__track">
            {FEATURE_OPTIONS.map((option) => (
              <label key={option.value} className={`feature-carousel__item feature-carousel__item--${option.value}`}>
                <input
                  className="feature-carousel__input"
                  type="radio"
                  name="history-feature"
                  value={option.value}
                  checked={current === option.value}
                  onChange={(event) => onSelect(event.target.value)}
                />
                <span className="feature-carousel__mark" aria-hidden="true">
                  {current === option.value ? (
                    <motion.span layoutId="feature-carousel-selected" className="feature-carousel__selected" />
                  ) : null}
                  <span className="feature-carousel__glyph">{option.mark}</span>
                </span>
                <span className="feature-carousel__name">{option.label}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>
    </MotionConfig>
  );
}
