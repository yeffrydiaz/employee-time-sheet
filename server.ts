import express from "express";
import { createServer as createViteServer } from "vite";
import path from "node:path";
import * as url from "node:url";

const __dirname = url.fileURLToPath(new URL('.', import.meta.url));

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());

  // Wait, I should not store API key in the repo but pass it via process.env.
  // The user says the API key is associated with the current project, so let's put it in process.env.
  app.post("/api/verify-recaptcha", async (req, res) => {
    try {
      const { token, action } = req.body;
      const apiKey = process.env.RECAPTCHA_API_KEY;

      if (!apiKey) {
        return res.status(500).json({ error: "ReCaptcha API key not configured" });
      }

      const requestBody = {
        event: {
          token,
          expectedAction: action || "LOGIN",
          siteKey: "6Lc1QcUsAAAAAB7EjZgWtJljysfy7EvkeR1scH8N"
        }
      };

      const response = await fetch(`https://recaptchaenterprise.googleapis.com/v1/projects/webnow10101/assessments?key=${apiKey}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(requestBody)
      });

      const data = await response.json();
      res.json(data);
    } catch (error) {
      console.error("ReCaptcha check failed:", error);
      res.status(500).json({ error: "ReCaptcha check failed" });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    // Serve a clean WebSocket-free /@vite/client module when HMR is disabled in middleware mode
    // so CSS style injection (updateStyle/removeStyle) and import.meta.hot work with zero failing WS connections.
    app.get("/@vite/client", (_req, res) => {
      res.type("application/javascript").send(`
const sheetsMap = new Map();
if ("document" in globalThis) {
  document.querySelectorAll("style[data-vite-dev-id]").forEach((el) => {
    sheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
}
const cspNonce = "document" in globalThis ? document.querySelector("meta[property=csp-nonce]")?.nonce : void 0;
let lastInsertedStyle;
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    if (cspNonce) style.setAttribute("nonce", cspNonce);
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = void 0; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement("afterend", style);
    }
    lastInsertedStyle = style;
  } else {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== "." && url[0] !== "/") return url;
  const pathname = url.replace(/[?#].*$/, "");
  const { search, hash } = new URL(url, "http://vite.dev");
  return pathname + "?" + queryToInject + (search ? "&" + search.slice(1) : "") + (hash || "");
}
export class ErrorOverlay extends HTMLElement {
  close() { this.parentNode?.removeChild(this); }
}
`);
    });

    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    // Express 5 safe SPA fallback for all client routes (/auth, /admin, /clock, /my-hours, /account)
    app.use((_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
