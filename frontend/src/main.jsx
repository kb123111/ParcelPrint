import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./styles.css";
import "./flow.css";
import "./print-dialog.css";
import "./inspector.css";

createRoot(document.getElementById("root")).render(<App />);
