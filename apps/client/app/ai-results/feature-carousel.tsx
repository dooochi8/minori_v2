import { useCallback, useId, useRef } from "react";
import { isAiRunFeatureId, type AiRunFeatureId } from "@minori/contracts";
import { motion, MotionConfig, useMotionValueEvent, useScroll, type MotionValue } from "motion/react";

import { OPENABLE_APPS } from "../app-shell-model";
import { LineIcon } from "../line-icon";
import { EASE_OUT, MOTION_BASE_SECONDS } from "../motion-tokens";
import { featureLabel } from "./labels";
import "./feature-carousel.css";

interface FeatureOption {
  readonly key: string;
  readonly feature: AiRunFeatureId | null;
  readonly label: string;
  readonly icon: AiRunFeatureId | "all";
}

const FEATURE_OPTIONS: readonly FeatureOption[] = [
  { key: "all", feature: null, label: "すべて", icon: "all" },
  ...OPENABLE_APPS.map((app) => app.id).filter(isAiRunFeatureId).map((id) => ({ key: id, feature: id, label: featureLabel(id), icon: id })),
];

const SELECTION_TRANSITION = { duration: MOTION_BASE_SECONDS, ease: EASE_OUT };

export interface CollapseGeometry {
  readonly start: number;
  readonly distance: number;
}

export function collapseProgress(scrollY: number, geometry: CollapseGeometry): number {
  if (geometry.distance <= 0) return scrollY > geometry.start ? 1 : 0;
  return Math.min(1, Math.max(0, (scrollY - geometry.start) / geometry.distance));
}

export interface CardGridSpace {
  readonly width: number;
  readonly gap: number;
  readonly cardMinWidth: number;
}

export function cardGrid(count: number, space: CardGridSpace): { readonly rows: number; readonly columns: number } {
  const perRow = Math.max(1, Math.floor((space.width + space.gap) / (space.cardMinWidth + space.gap)));
  const rows = Math.ceil(count / perRow);
  return { rows, columns: Math.ceil(count / rows) };
}

export function mounted<Part extends HTMLElement>(part: Part | null): Part {
  if (part === null) throw new Error("FEATURE_CAROUSEL_PART_NOT_MOUNTED");
  return part;
}

function arrangeCards(origin: HTMLElement, track: HTMLElement, section: HTMLElement) {
  const style = getComputedStyle(track);
  const { rows, columns } = cardGrid(track.childElementCount, {
    width: track.getBoundingClientRect().width - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight),
    gap: Number.parseFloat(style.columnGap),
    cardMinWidth: origin.getBoundingClientRect().width,
  });
  section.style.setProperty("--feature-carousel-fit-rows", String(rows));
  section.style.setProperty("--feature-carousel-fit-columns", String(columns));
}

function measureGeometry(origin: HTMLElement, carousel: HTMLElement): CollapseGeometry {
  const style = getComputedStyle(carousel);
  const stickyTop = Number.parseFloat(style.top);
  const distance = Number.parseFloat(style.getPropertyValue("--feature-carousel-collapse-distance"));
  return {
    start: origin.getBoundingClientRect().top + window.scrollY - (Number.isFinite(stickyTop) ? stickyTop : 0),
    distance: Number.isFinite(distance) ? distance : 0,
  };
}

function paint(carousel: HTMLElement, scrollY: number, geometry: CollapseGeometry) {
  carousel.style.setProperty("--scroll-collapse", String(collapseProgress(scrollY, geometry)));
  carousel.dataset["stuck"] = scrollY > geometry.start ? "true" : "false";
}

function useCollapseOnScroll(scrollY: MotionValue<number>) {
  const origin = useRef<HTMLSpanElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const carousel = useRef<HTMLDivElement | null>(null);
  const geometry = useRef<CollapseGeometry | null>(null);

  useMotionValueEvent(scrollY, "change", (value) => {
    if (carousel.current !== null && geometry.current !== null) paint(carousel.current, value, geometry.current);
  });

  const attach = useCallback((element: HTMLDivElement | null) => {
    carousel.current = element;
    if (element === null) return undefined;
    const remeasure = () => {
      const start = mounted(origin.current);
      arrangeCards(start, mounted(track.current), mounted(element.parentElement));
      geometry.current = measureGeometry(start, element);
      paint(element, window.scrollY, geometry.current);
    };
    remeasure();
    const observer = new ResizeObserver(remeasure);
    observer.observe(document.body);
    window.addEventListener("resize", remeasure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", remeasure);
      geometry.current = null;
    };
  }, []);

  return { origin, track, attach };
}

export function FeatureCarousel({
  selected,
  onSelect,
}: {
  readonly selected: AiRunFeatureId | null;
  readonly onSelect: (feature: AiRunFeatureId | null) => void;
}) {
  const groupId = useId();
  const { scrollY } = useScroll();
  const { origin, track, attach } = useCollapseOnScroll(scrollY);

  return (
    <MotionConfig reducedMotion="user" transition={SELECTION_TRANSITION}>
      <span ref={origin} className="feature-carousel__origin" aria-hidden="true" />
      <div ref={attach} className="feature-carousel">
        <fieldset className="feature-carousel__band" aria-labelledby={`${groupId}-legend`}>
          <legend id={`${groupId}-legend`} className="sr-only">AI App で絞り込む</legend>
          <div ref={track} className="feature-carousel__track">
            {FEATURE_OPTIONS.map((option) => (
              <label key={option.key} className="feature-carousel__item" data-ai-app={option.key}>
                <input
                  className="feature-carousel__input"
                  type="radio"
                  name={groupId}
                  value={option.key}
                  checked={selected === option.feature}
                  onChange={() => onSelect(option.feature)}
                />
                <span className="feature-carousel__mark" aria-hidden="true">
                  {selected === option.feature ? (
                    <motion.span layoutId={`${groupId}-selected`} className="feature-carousel__selected" data-still-on-load="feature-carousel-selected" />
                  ) : null}
                  <span className="feature-carousel__glyph"><LineIcon name={option.icon} /></span>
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
