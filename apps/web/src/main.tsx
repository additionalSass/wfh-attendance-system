import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "antd/dist/reset.css";
import "./index.css";
import App from "./App";
import { applyThemeTokens } from "./app/theme";
applyThemeTokens();
import { takeResetToken } from "./auth/pages";
// Consume the fragment once before StrictMode, routing or asynchronous session restoration.
const resetToken = takeResetToken();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App resetToken={resetToken} />
  </StrictMode>,
);
