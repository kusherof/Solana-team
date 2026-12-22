import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

/** Политика безопасности страницы: чужой код не запустится, а данные не уйдут никуда, кроме сети Solana и сервера мира. */
function csp(env: Record<string, string>) {
  const rpc = new URL(env.VITE_RPC_URL || "https://api.devnet.solana.com");
  const local = rpc.hostname === "localhost";
  const relays = env.VITE_RELAY ? env.VITE_RELAY.split(",").map((s) => new URL(s.trim()).origin) : ["wss://broker.emqx.io:8084", "wss://broker.hivemq.com:8884"];
  const connect = ["'self'", rpc.origin, local ? "ws://localhost:*" : `wss://${rpc.host}`, ...relays, "ws://localhost:*"]; // ws://localhost — связь с кошельком-приложением на Android
  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: blob: https:",
    `connect-src ${[...new Set(connect)].join(" ")} data: blob:`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
  return {
    name: "glimmo-csp",
    apply: "build" as const,
    transformIndexHtml: () => [
      { tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: policy }, injectTo: "head-prepend" as const },
      { tag: "meta", attrs: { name: "referrer", content: "strict-origin-when-cross-origin" }, injectTo: "head-prepend" as const },
    ],
  };
}

/** Стили кошелька тянут чужой шрифт с Google. У игры свои, поэтому строку вырезаем. */
const noForeignFonts = {
  name: "glimmo-no-foreign-fonts",
  enforce: "pre" as const,
  transform: (code: string, id: string) => (id.includes("wallet-adapter-react-ui") && id.endsWith(".css") ? code.replace(/@import url\([^)]*fonts\.googleapis[^)]*\);?/g, "") : undefined),
};

/** Отпечаток кода внешности: изменился — браузеры сами перерисуют сохранённые портреты. */
const look = createHash("sha256");
for (const f of ["pet3d", "sculpt", "species", "studio", "stage3d", "diorama", "nature", "model"]) look.update(readFileSync(new URL(`./src/game/${f}.ts`, import.meta.url)));

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), "VITE_"), ...process.env } as Record<string, string>;
  return {
    base: "./",
    // демо одним файлом встраивается в чужую страницу и в сеть не ходит, ему политика не нужна
    plugins: [noForeignFonts, react(), ...(env.VITE_DEMO_ONLY === "1" ? [] : [csp(env)])],
    define: { __LOOK__: JSON.stringify(look.digest("hex").slice(0, 10)), "process.env": {}, global: "globalThis" },
    resolve: { alias: { buffer: "buffer/" } },
    optimizeDeps: { include: ["buffer"] },
  };
});
