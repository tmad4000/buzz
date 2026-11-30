export type View = { id: string; title: string; code: string };
export type Row = { id: string; author: string; source: string; text: string };

export function readViews(storage: Storage, key: string): View[] {
  try {
    const raw: unknown = JSON.parse(storage.getItem(key) ?? "[]");
    return Array.isArray(raw)
      ? raw.filter(
          (v) =>
            v &&
            typeof v.id === "string" &&
            typeof v.title === "string" &&
            typeof v.code === "string",
        )
      : [];
  } catch {
    return [];
  }
}

export function visibleRows(): Row[] {
  const source =
    document.querySelector('[data-testid="chat-title"]')?.textContent?.trim() ??
    "";
  const timeline = document.querySelector('[data-testid="message-timeline"]');
  return Array.from(
    timeline?.querySelectorAll<HTMLElement>("[data-message-id]") ?? [],
  )
    .slice(-300)
    .map((node) => ({
      id: node.dataset.messageId ?? "",
      author:
        node
          .querySelector('[data-testid="message-author"]')
          ?.textContent?.trim() ?? "",
      source,
      text: (
        node.querySelector<HTMLElement>('[data-testid="message-body"]')
          ?.innerText ?? ""
      ).slice(0, 4000),
    }))
    .filter((row) => row.id && row.text);
}

// Parse in an inert template. Copy only display elements and layout attributes
// to a script-free, opaque-origin frame. Never attach the supplied nodes.
export function viewDocument(html: string): string {
  const template = document.createElement("template");
  template.innerHTML = html;
  const target = document.createElement("template");
  const allowed = new Set(
    "article section main header footer div span p h1 h2 h3 h4 h5 h6 small strong em b i pre code blockquote ul ol li table caption thead tbody tfoot tr td th details summary dl dt dd br hr style".split(
      " ",
    ),
  );
  const drop = new Set([
    "script",
    "iframe",
    "object",
    "embed",
    "link",
    "meta",
    "base",
    "svg",
    "math",
    "template",
    "noscript",
  ]);
  function append(from: Node, to: Node) {
    for (const child of Array.from(from.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        to.appendChild(document.createTextNode(child.textContent ?? ""));
        continue;
      }
      if (!(child instanceof Element) || drop.has(child.localName)) continue;
      if (!allowed.has(child.localName)) {
        append(child, to);
        continue;
      }
      const copy = document.createElement(child.localName);
      for (const attr of [
        "class",
        "id",
        "style",
        "colspan",
        "rowspan",
        "scope",
        "open",
        "title",
      ]) {
        if (child.hasAttribute(attr))
          copy.setAttribute(attr, child.getAttribute(attr) ?? "");
      }
      // Reject a premature raw-text closing tag on serialization.
      if (child.localName === "style")
        copy.textContent = (child.textContent ?? "").replace(/<\/style/gi, "");
      else append(child, copy);
      to.appendChild(copy);
    }
  }
  append(template.content, target.content);
  return (
    "<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'\"><style>:root{color-scheme:light dark}body{font:14px/1.5 system-ui;margin:16px}h1{font:600 23px/1.2 Georgia,serif}table{border-collapse:collapse;width:100%}th,td{border:1px solid #8887;padding:6px;text-align:left;vertical-align:top}summary{cursor:pointer}p{overflow-wrap:anywhere}</style>" +
    target.innerHTML
  );
}
