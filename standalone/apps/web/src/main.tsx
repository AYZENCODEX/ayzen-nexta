import "./csrfFetch"; // installs the CSRF header before first request
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Router } from "wouter";
import App from "./App";
import { ViewBoundary } from "./pages/nexta/Boundary";

/** Production entry. The demo entry (demo.html -> demo/main.tsx) is separate. */
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Router>
      <ViewBoundary what="nexta">
        <App />
      </ViewBoundary>
    </Router>
  </StrictMode>,
);
