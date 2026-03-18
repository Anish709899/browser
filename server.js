const express = require("express");
const path = require("path");

const app = express();

app.use(express.urlencoded({ extended: false }));
app.use("/public", express.static(path.join(__dirname, "public")));

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function normalizeAndValidateUrl(input) {
  const raw = String(input ?? "").trim();
  if (!raw) return { ok: false, error: "Please enter a URL." };

  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw)
    ? raw
    : `https://${raw}`;

  let url;
  try {
    url = new URL(withScheme);
  } catch {
    return { ok: false, error: "That doesn’t look like a valid URL." };
  }

  if (!["http:", "https:"].includes(url.protocol)) {
    return { ok: false, error: "Only http:// and https:// URLs are supported." };
  }

  return { ok: true, url };
}

function renderShell({ urlValue = "", error = "" } = {}) {
  const urlParam = urlValue ? `?url=${encodeURIComponent(urlValue)}` : "";
  const errorHtml = error
    ? `<div class="error" role="alert">${escapeHtml(error)}</div>`
    : "";

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Simple Web Browser</title>
    <link rel="stylesheet" href="/public/styles.css" />
  </head>
  <body>
    <header class="topbar">
      <div class="brand">Simple Browser</div>
      <form class="bar" action="/browse" method="post">
        <input
          class="url"
          type="text"
          name="url"
          inputmode="url"
          placeholder="Enter a URL (example.com or https://example.com)"
          value="${escapeHtml(urlValue)}"
          autocomplete="off"
          spellcheck="false"
          aria-label="URL"
        />
        <button class="go" type="submit">Go</button>
      </form>
    </header>
    <main class="main">
      ${errorHtml}
      <div class="viewport">
        ${
          urlValue
            ? `<iframe class="frame" title="Webpage view" src="/proxy${urlParam}"></iframe>`
            : `<div class="placeholder">
                 <div class="placeholderTitle">Type a URL above to browse.</div>
                 <div class="placeholderSub">This fetches page HTML on the server and renders it here.</div>
               </div>`
        }
      </div>
    </main>
  </body>
</html>`;
}

app.get("/", (req, res) => {
  const urlValue = typeof req.query.url === "string" ? req.query.url : "";
  const error = typeof req.query.error === "string" ? req.query.error : "";
  res.type("html").send(renderShell({ urlValue, error }));
});

app.post("/browse", (req, res) => {
  const parsed = normalizeAndValidateUrl(req.body?.url);
  if (!parsed.ok) {
    res.redirect(`/?error=${encodeURIComponent(parsed.error)}`);
    return;
  }
  res.redirect(`/?url=${encodeURIComponent(parsed.url.toString())}`);
});

async function readBodyWithLimit(response, limitBytes) {
  const reader = response.body?.getReader?.();
  if (!reader) {
    const ab = await response.arrayBuffer();
    if (ab.byteLength > limitBytes) throw new Error("Response too large.");
    return Buffer.from(ab);
  }

  const chunks = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > limitBytes) throw new Error("Response too large.");
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

function injectBaseTag(html, finalUrl) {
  const baseTag = `<base href="${escapeHtml(finalUrl)}" />`;
  if (/<head\b[^>]*>/i.test(html)) {
    return html.replace(/<head\b([^>]*)>/i, (m) => `${m}\n    ${baseTag}`);
  }
  return `<!doctype html><head>${baseTag}</head>${html}`;
}

app.get("/proxy", async (req, res) => {
  const urlRaw = typeof req.query.url === "string" ? req.query.url : "";
  const parsed = normalizeAndValidateUrl(urlRaw);
  if (!parsed.ok) {
    res
      .status(400)
      .type("html")
      .send(
        `<pre style="font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace;">${escapeHtml(
          parsed.error
        )}</pre>`
      );
    return;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const upstream = await fetch(parsed.url, {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        // Some sites block default fetch UAs; this helps a bit.
        "user-agent":
          "simple-browser/1.0 (+https://localhost) node-fetch-like",
        accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });

    const finalUrl = upstream.url || parsed.url.toString();
    const contentType = upstream.headers.get("content-type") || "text/plain";

    if (!upstream.ok) {
      res
        .status(502)
        .type("html")
        .send(
          `<pre style="font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace;">Upstream returned HTTP ${escapeHtml(
            upstream.status
          )} ${escapeHtml(upstream.statusText)}\n\nURL: ${escapeHtml(
            finalUrl
          )}</pre>`
        );
      return;
    }

    const bodyBuf = await readBodyWithLimit(upstream, 2 * 1024 * 1024);

    if (/text\/html/i.test(contentType)) {
      const html = bodyBuf.toString("utf8");
      const withBase = injectBaseTag(html, finalUrl);
      res.status(200).type(contentType).send(withBase);
      return;
    }

    if (/^text\//i.test(contentType) || /json/i.test(contentType)) {
      const text = bodyBuf.toString("utf8");
      res.status(200).type("html").send(`<!doctype html>
<meta charset="utf-8" />
<title>Non-HTML response</title>
<pre style="white-space: pre-wrap; word-break: break-word; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace;">Content-Type: ${escapeHtml(
        contentType
      )}\nURL: ${escapeHtml(finalUrl)}\n\n${escapeHtml(text)}</pre>`);
      return;
    }

    res.status(200);
    res.setHeader("content-type", contentType);
    res.send(bodyBuf);
  } catch (err) {
    const msg =
      err?.name === "AbortError"
        ? "Request timed out."
        : "Failed to fetch that URL.";
    res
      .status(502)
      .type("html")
      .send(
        `<pre style="font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace;">${escapeHtml(
          msg
        )}\n\n${escapeHtml(String(err?.message || err))}</pre>`
      );
  } finally {
    clearTimeout(timeout);
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`Simple Browser running on http://localhost:${PORT}`);
});

