import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "@fontsource/luckiest-guy/400.css";
import "@fontsource-variable/fredoka";
import "./styles.css";
import { App } from "./App";
import { restoreAccount } from "./lib/account";
import { applyTheme } from "./lib/theme";

applyTheme();

void restoreAccount();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
