import "./polyfills";
import React, { useMemo } from "react";
import ReactDOM from "react-dom/client";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import App from "./App";
import Guard, { watchUpdates } from "./components/Guard";
import Gallery from "./components/Gallery";
import { RPC_URL } from "./game/chain";
import "@solana/wallet-adapter-react-ui/styles.css";
import "./styles.css";

/** Игру с кошельком нельзя открыть внутри чужого сайта: так подсовывают невидимые кнопки. */
const framed = window.top !== window.self && import.meta.env.VITE_DEMO_ONLY !== "1";

function Root() {
  // Phantom и другие кошельки подхватываются через Wallet Standard
  const wallets = useMemo(() => [], []);
  if (framed)
    return (
      <main className="view">
        <div className="panel hero">
          <h2>Откройте Glimmo в отдельной вкладке</h2>
          <p>Внутри чужих сайтов игра не запускается: так безопаснее для вашего кошелька.</p>
          <a className="btn btn-play" href={location.href} target="_blank" rel="noreferrer">
            Открыть игру
          </a>
        </div>
      </main>
    );
  return (
    <ConnectionProvider endpoint={RPC_URL}>
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider>
          {location.search.includes("gallery") ? <Gallery /> : <App />}
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}

watchUpdates();
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Guard>
      <Root />
    </Guard>
  </React.StrictMode>
);
