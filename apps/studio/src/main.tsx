import { createRoot } from "react-dom/client";
import { Workspace } from "./features/plans/Workspace";
import "./studio.css";
const root = document.getElementById("root");
if (root) createRoot(root).render(<Workspace />);
