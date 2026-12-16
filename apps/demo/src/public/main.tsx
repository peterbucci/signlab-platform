import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router-dom";
import { VisitorApp } from "./VisitorApp";
import "./visitor.css";

const root = document.getElementById("root");
if (!root) throw new Error("SignLab application root is unavailable.");
createRoot(root).render(
  <HashRouter>
    <VisitorApp />
  </HashRouter>,
);
