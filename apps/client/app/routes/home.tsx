import {
  isHealthResponse,
  type HealthResponse,
} from "@minori/contracts";
import { formatServiceStatus } from "@minori/features";
import { useEffect, useState } from "react";

type HealthState =
  | { kind: "checking" }
  | { kind: "online"; health: HealthResponse }
  | { kind: "offline" };

export function meta() {
  return [
    { title: "minori | 最小アプリ" },
    {
      name: "description",
      content: "WebとiOSで共有するminoriのPhase 0アプリシェル",
    },
  ];
}

export default function Home() {
  const [health, setHealth] = useState<HealthState>({ kind: "checking" });

  useEffect(() => {
    const controller = new AbortController();

    void fetch("/api/health", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Health check failed");
        const body: unknown = await response.json();
        if (!isHealthResponse(body)) throw new Error("Invalid health response");
        setHealth({ kind: "online", health: body });
      })
      .catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          setHealth({ kind: "offline" });
        }
      });

    return () => controller.abort();
  }, []);

  const statusLabel =
    health.kind === "online"
      ? formatServiceStatus(health.health)
      : health.kind === "checking"
        ? "確認中"
        : "APIを起動してください";

  return (
    <main className="page-shell">
      <section className="hero" aria-labelledby="hero-title">
        <div className="eyebrow">MINORI / PHASE 0</div>
        <h1 id="hero-title">
          小さく始めて、
          <span>確かに育てる。</span>
        </h1>
        <p className="lede">
          React Routerの同じUI成果物を、WebとCapacitor iOS shellで共有する最小構成です。
        </p>

        <div className="status-grid">
          <article className="status-card">
            <div className="status-icon" aria-hidden="true">W</div>
            <div>
              <p className="status-kicker">SHARED UI</p>
              <h2>Web / iOS</h2>
              <p>ひとつのクライアントソース</p>
            </div>
          </article>

          <article className="status-card">
            <div
              className={`status-dot status-dot--${health.kind}`}
              aria-hidden="true"
            />
            <div>
              <p className="status-kicker">WORKER HEALTH</p>
              <h2>{statusLabel}</h2>
              <p>/api/health</p>
            </div>
          </article>
        </div>
      </section>

      <footer>
        <span>SETUP-03</span>
        <span>React Router 7 · Hono · Capacitor 8</span>
      </footer>
    </main>
  );
}
