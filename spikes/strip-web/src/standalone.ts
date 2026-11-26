// Standalone page entry (dist/index.html): embeds the Go files at build time and mounts the strip.
// Options come from the URL query: cols=2|1|3|auto, lazy=1, lazyMargin=0.5, card=body|pane,
// wrap=1, hover=<ms>, contain=0, snap=mandatory|proximity|none|js.
import { mountStrip, type StripOptions } from "../client/strip";
import certificate from "gram:server/internal/tailnetgateway/certificate.go";
import gateway from "gram:server/internal/tailnetgateway/gateway.go";
import statestore from "gram:server/internal/tailnetgateway/statestore.go";

const params = new URLSearchParams(location.search);
const colsParam = params.get("cols");
const options: StripOptions = {
  cols: colsParam === "auto" ? "auto" : Number(colsParam ?? 2) || 2,
  lazy: params.get("lazy") === "1",
  lazyMargin: Number(params.get("lazyMargin") ?? 0.5),
  cardMode: params.get("card") === "pane" ? "pane" : "body",
  hoverMs: Number(params.get("hover") ?? 300),
  wrap: params.get("wrap") === "1",
  contain: params.get("contain") !== "0",
  snap: (["proximity", "none", "js"].includes(params.get("snap") ?? "") ? params.get("snap") : "mandatory") as StripOptions["snap"],
};

const page = document.createElement("style");
page.textContent = "html, body { margin: 0; height: 100%; background: #181B1A; color-scheme: dark; }";
document.head.append(page);
document.body.style.height = "100vh";

const handle = mountStrip(
  document.body,
  { "certificate.go": certificate, "gateway.go": gateway, "statestore.go": statestore },
  options,
);
(window as unknown as { __spike: unknown }).__spike = handle.api;
