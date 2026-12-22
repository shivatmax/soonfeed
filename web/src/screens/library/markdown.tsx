/** A small reading view for memory files. It builds React elements only, so all text is escaped and no HTML is ever run.
    Headings, lists (nested), bold, code, tables, quotes and http/https links. Everything else stays as written. */
import { createElement, type ReactNode } from "react";

export const safeUrl = (url: string): string | null => (/^https?:\/\/[^\s]+$/i.test(url.trim()) ? url.trim() : null);

const INLINE = /(`[^`\n]+`)|(\*\*(?=\S)([\s\S]*?\S)\*\*)|(\[([^\]\n]*)\]\(((?:[^()\s]|\([^()\s]*\))*)\))|(https?:\/\/[^\s<>()\]]+[^\s<>()\].,;:!?'"])/g;

export function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    const key = m.index;
    if (m[1]) out.push(<code key={key}>{m[1].slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={key}>{inline(m[3]!)}</strong>);
    else {
      const href = safeUrl(m[4] ? m[6]! : m[7]!);
      out.push(href ? <a key={key} href={href} target="_blank" rel="noopener noreferrer">{m[4] ? m[5] || href : href}</a> : m[0]);
    }
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(?:\s+(.*))?$/;
const cells = (line: string) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
const isRule = (line: string) => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(line) && line.includes("-") && line.includes("|");
const starts = (lines: string[], i: number) => /^(#{1,6}\s|```|>|\s*([-*_])(\s*\2){2,}\s*$)/.test(lines[i]!) || ITEM.test(lines[i]!) || (lines[i]!.includes("|") && isRule(lines[i + 1] ?? ""));

type Item = { text: string[]; indent: number; ordered: boolean };

function list(items: Item[], key: number): ReactNode {
  const base = items[0]!.indent, out: ReactNode[] = [];
  let i = 0;
  while (i < items.length) {
    const ordered = items[i]!.ordered, group: ReactNode[] = [], first = i;
    while (i < items.length && items[i]!.ordered === ordered) {
      const item = items[i]!;
      let j = i + 1;
      while (j < items.length && items[j]!.indent > Math.max(base, item.indent)) j++;
      group.push(<li key={i}>{inline(item.text.join(" "))}{j > i + 1 && list(items.slice(i + 1, j), i)}</li>);
      i = j;
    }
    out.push(createElement(ordered ? "ol" : "ul", { key: `${key}-${first}` }, group));
  }
  return out.length === 1 ? out[0] : <div key={key}>{out}</div>;
}

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n"), blocks: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!, key = i;
    if (!line.trim()) { i++; continue; }
    const head = /^(#{1,6})\s+(.*)$/.exec(line);
    if (head) { blocks.push(createElement(`h${Math.min(6, head[1]!.length + 1)}`, { key }, inline(head[2]!))); i++; continue; }
    if (line.startsWith("```")) {
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i]!.startsWith("```"); i++) code.push(lines[i]!);
      i++;
      blocks.push(<pre key={key}><code>{code.join("\n")}</code></pre>);
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { blocks.push(<hr key={key} />); i++; continue; }
    if (line.includes("|") && isRule(lines[i + 1] ?? "")) {
      const header = cells(line), rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i]!.includes("|") && lines[i]!.trim(); i++) rows.push(cells(lines[i]!));
      blocks.push(
        <div key={key} className="lib-md-table" tabIndex={0} role="group" aria-label="Table"><table>
          <thead><tr>{header.map((c, n) => <th key={n} scope="col">{inline(c)}</th>)}</tr></thead>
          <tbody>{rows.map((r, n) => <tr key={n}>{header.map((_, c) => <td key={c}>{inline(r[c] ?? "")}</td>)}</tr>)}</tbody>
        </table></div>,
      );
      continue;
    }
    if (line.startsWith(">")) {
      const quote: string[] = [];
      for (; i < lines.length && lines[i]!.startsWith(">"); i++) quote.push(lines[i]!.replace(/^>\s?/, ""));
      blocks.push(<blockquote key={key}>{inline(quote.join(" "))}</blockquote>);
      continue;
    }
    if (ITEM.test(line)) {
      const items: Item[] = [];
      for (; i < lines.length; i++) {
        const l = lines[i]!, m = ITEM.exec(l);
        if (m) items.push({ indent: m[1]!.replace(/\t/g, "    ").length, ordered: /\d/.test(m[2]!), text: [m[3] ?? ""] });
        else if (/^\s+\S/.test(l)) items[items.length - 1]!.text.push(l.trim()); // a wrapped line belongs to its item
        else if (!(!l.trim() && ITEM.test(lines[i + 1] ?? ""))) break;
      }
      blocks.push(list(items, key));
      continue;
    }
    const para = [line];
    for (i++; i < lines.length && lines[i]!.trim() && !starts(lines, i); i++) para.push(lines[i]!);
    blocks.push(<p key={key}>{inline(para.join(" "))}</p>);
  }
  return <div className="lib-md">{blocks}</div>;
}
