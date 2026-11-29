import type { Html } from "@effect/ui/html";
import type { MarkedToken, Token } from "marked";
import { type Child, table } from "../../ui/primitives";

// Render Markdown as VNodes. Raw HTML is text and link protocols are constrained.
export function markdown<Message>(
  h: Html.H<Message>,
  tokens: Token[],
): Child<Message>[] {
  const nested = (token: { tokens?: Token[]; text?: string }) =>
    token.tokens ? markdown(h, token.tokens) : [token.text ?? ""];
  return tokens.flatMap((raw): Child<Message>[] => {
    const token = raw as MarkedToken;
    switch (token.type) {
      case "space":
        return [];
      case "paragraph":
        return [h.p.children(nested(token))];
      case "heading":
        return [h.h3.children(nested(token))];
      case "text":
        return nested(token);
      case "strong":
        return [h.strong.children(nested(token))];
      case "em":
        return [h.em.children(nested(token))];
      case "del":
        return [h.del.children(nested(token))];
      case "codespan":
        return [h.code.children(token.text)];
      case "code":
        return [h.pre.children(h.code.children(token.text))];
      case "blockquote":
        return [h.blockquote.children(markdown(h, token.tokens))];
      case "list":
        return [
          token.ordered
            ? h.ol.children(
                token.items.map((item) =>
                  h.li.children(markdown(h, item.tokens)),
                ),
              )
            : h.ul.children(
                token.items.map((item) =>
                  h.li.children(markdown(h, item.tokens)),
                ),
              ),
        ];
      case "link":
        return [
          /^(https?:|mailto:|\/|#)/i.test(token.href) &&
          !token.href.startsWith("//")
            ? h.a
                .attr("href", token.href)
                .attr("rel", "noopener noreferrer")
                .children(nested(token))
            : h.span.children(nested(token)),
        ];
      case "br":
        return [h.br];
      case "hr":
        return [h.hr];
      case "table":
        return [
          table(h, {
            caption: "Genie answer table",
            headers: token.header.map((cell) => cell.text),
            // Markdown and query results are immutable snapshots without row IDs.
            rows: token.rows.map((row, index) => ({
              key: String(index),
              cells: row.map((cell) =>
                h.span.children(markdown(h, cell.tokens)),
              ),
            })),
          }),
        ];
      default:
        return ["text" in token ? String(token.text) : token.raw];
    }
  });
}
