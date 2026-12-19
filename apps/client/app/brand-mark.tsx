import "./brand-mark.css";

const BRAND_MARK = { src: "/brand/minori-mark.webp", width: 288, height: 256 } as const;

export function BrandMark({ className }: { readonly className: string }) {
  return <img className={className} src={BRAND_MARK.src} width={BRAND_MARK.width} height={BRAND_MARK.height} alt="" draggable={false} />;
}

export function BrandLink({ size }: { readonly size: "large" | "compact" }) {
  return (
    <a className={`brand brand--${size} touch-target`} href="/">
      <img className="brand__mark" src={BRAND_MARK.src} width={BRAND_MARK.width} height={BRAND_MARK.height} alt="minori" draggable={false} />
    </a>
  );
}
