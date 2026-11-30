// This source also serves as an editable starting point for the coding agent.
globalThis.renderBuzz = function renderBuzz(rows) {
  const escapeHtml = (value) =>
    String(value).replace(
      /[&<>"']/g,
      (ch) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[ch],
    );
  const groups = new Map();
  for (const row of rows) {
    if (
      !/\b(approv(?:e|al)|decision|blocked|waiting (?:for|on)|need(?:s)? (?:your|a decision))\b/i.test(
        row.text,
      )
    )
      continue;
    const kind = /approv/i.test(row.text)
      ? "Approval"
      : /blocked|waiting/i.test(row.text)
        ? "Blocked"
        : "Decision";
    const source = row.source || "Current conversation";
    const cell = groups.get(source) || {
      Approval: [],
      Blocked: [],
      Decision: [],
    };
    cell[kind].push(row);
    groups.set(source, cell);
  }
  const header = "<h1>Decisions by source</h1>";
  if (!groups.size)
    return (
      header +
      "<p>No visible messages mention an approval, a decision, or a blocker.</p>"
    );
  const kinds = ["Approval", "Blocked", "Decision"];
  return (
    header +
    "<table><thead><tr><th>Source</th>" +
    kinds.map((k) => "<th>" + k + "</th>").join("") +
    "</tr></thead><tbody>" +
    [...groups]
      .map(
        ([name, cell]) =>
          "<tr><th>" +
          escapeHtml(name) +
          "</th>" +
          kinds
            .map(
              (k) =>
                "<td>" +
                cell[k]
                  .map(
                    (r) =>
                      "<details><summary>" +
                      escapeHtml(r.author || "Message") +
                      "</summary><p>" +
                      escapeHtml(r.text) +
                      "</p></details>",
                  )
                  .join("") +
                "</td>",
            )
            .join("") +
          "</tr>",
      )
      .join("") +
    "</tbody></table>"
  );
};
