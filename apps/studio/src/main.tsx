import { Desktop } from "./app/Desktop";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import "./studio.css";
import "./app/studio-v2.css";
const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <Desktop>
      <App />
    </Desktop>,
  );
