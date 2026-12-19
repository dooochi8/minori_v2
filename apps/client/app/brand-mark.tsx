import "./brand-mark.css";

export const BRAND_MARK = { src: "/brand/minori-mark.webp", type: "image/webp", width: 288, height: 256 } as const;

export function BrandMark({ className }: { readonly className: string }) {
  return <img className={className} src={BRAND_MARK.src} width={BRAND_MARK.width} height={BRAND_MARK.height} alt="" draggable={false} />;
}

export function BrandLink({ size }: { readonly size: "large" | "compact" }) {
  return (
    <a className={size === "large" ? "brand brand--large touch-target" : "brand touch-target"} href="/" aria-label="minori">
      <BrandMark className="brand__mark" />
    </a>
  );
}
