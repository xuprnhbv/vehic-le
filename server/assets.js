// Serves public/ so that switching pages needs as few round trips as possible:
//  - HTML pages link to scripts and styles as file.js?v=<hash>; a matching URL is cached
//    forever, and a deploy that changes any of them changes the hash.
//  - Pages are the same for every visitor, so browsers may reuse them for a few minutes
//    (public/shell.js warms the ones in the menu).
// Outside production pages are rebuilt per request, so edits show up on refresh.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const express = require("express");

const PUBLIC_DIR = path.join(__dirname, "..", "public");
const IS_PROD = process.env.NODE_ENV === "production";
const PAGE_CACHE = IS_PROD ? "public, max-age=300" : "no-cache";

function build() {
  const files = fs.readdirSync(PUBLIC_DIR).sort();
  const hash = crypto.createHash("sha256");
  for (const f of files) {
    if (/\.(js|css)$/.test(f)) hash.update(f).update(fs.readFileSync(path.join(PUBLIC_DIR, f)));
  }
  const version = hash.digest("hex").slice(0, 10);
  const pages = new Map();
  for (const f of files) {
    if (!f.endsWith(".html")) continue;
    const html = fs.readFileSync(path.join(PUBLIC_DIR, f), "utf8")
      .replace(/\b(src|href)="(\/?[\w-]+\.(?:js|css))"/g, `$1="$2?v=${version}"`);
    pages.set(`/${f}`, html);
  }
  pages.set("/", pages.get("/index.html"));
  return { version, pages };
}

const built = build();
const current = () => (IS_PROD ? built : build());

const router = express.Router();

router.use((req, res, next) => {
  if (req.method !== "GET" && req.method !== "HEAD") return next();
  if (req.path !== "/" && !req.path.endsWith(".html")) return next();
  const html = current().pages.get(req.path);
  if (!html) return next();
  res.set("Cache-Control", PAGE_CACHE).type("html").send(html);
});

router.use(express.static(PUBLIC_DIR, {
  setHeaders(res) {
    const { v } = res.req.query;
    if (v && v === current().version) res.set("Cache-Control", "public, max-age=31536000, immutable");
  },
}));

module.exports = { router };
