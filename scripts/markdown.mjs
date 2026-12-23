// The small part of Markdown the business cases use: headings, paragraphs, lists, tables, bold,
// code, links and numbered sources. [3] in the text jumps to source 3 under "Sources".
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const host = (u) => { try { return new URL(u.replace(/&amp;/g, '&')).hostname.replace(/^www\./, ''); } catch (e) { return u; } };
const a = (u, t) => `<a href="${u}" rel="noopener nofollow">${t}</a>`;

export function markdown(text) {
  const lines = text.replace(/\r/g, '').split('\n'), out = [];
  const sources = new Set();
  let inSources = false;
  for (const l of lines) { if (/^#+ /.test(l)) inSources = /^#+ (\d+\. )?sources/i.test(l); else if (inSources) { const m = l.match(/^\s*(?:[-*] )?\[?(\d+)[\].)]/); if (m) sources.add(m[1]); } }
  const inline = (raw) => {
    const keep = [], hold = (h) => '\u0001' + (keep.push(h) - 1) + '\u0002';
    let s = esc(raw)
      .replace(/`([^`]+)`/g, (m, c) => hold(`<code>${c}</code>`))
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (m, t, u) => hold(a(u, t)))
      .replace(/https?:\/\/[^\s<>()|]*[^\s<>()|.,;:]/g, (u) => hold(a(u, host(u))));
    s = s.replace(/\[(\d+)\]/g, (m, n) => (sources.has(n) ? `<a class="ref" href="#source-${n}">${n}</a>` : m))
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
    return s.replace(/\u0001(\d+)\u0002/g, (m, n) => keep[n]);
  };
  const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  inSources = false;
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    let m;
    if (!l.trim()) { i++; continue; }
    if ((m = l.match(/^(#{1,4}) (.+)$/))) { inSources = /^(\d+\. )?sources/i.test(m[2]); const h = Math.max(2, m[1].length); out.push(`<h${h}>${inline(m[2].trim())}</h${h}>`); i++; continue; }
    if (/^\s*\|/.test(l) && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1] || '')) {
      const top = cells(l), rows = []; i += 2;
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(cells(lines[i++]));
      out.push(`<div class="scroll" tabindex="0" role="region" aria-label="Table: ${esc(top.join(', '))}"><table><thead><tr>${top.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if (/^\s*([-*]|\d+[.)]|\[\d+\]) /.test(l)) {
      const numbered = !/^\s*[-*] /.test(l), items = [], item = /^\s*(?:[-*]|(\d+)[.)]|\[(\d+)\]) +(.*)$/;
      while (i < lines.length && lines[i].trim() && !/^(#|\s*\|)/.test(lines[i])) {
        const x = lines[i++].match(item);
        if (x) items.push([x[1] || x[2], x[3]]); else items[items.length - 1][1] += ' ' + lines[i - 1].trim();
      }
      out.push(`<${numbered ? 'ol' : 'ul'}>${items.map(([n, t]) => { const y = !n && inSources && t.match(/^\[(\d+)\]/), id = inSources && (n || (y && y[1])); return `<li${id ? ` id="source-${id}"` : ''}${n ? ` value="${n}"` : ''}>${inline(t)}</li>`; }).join('')}</${numbered ? 'ol' : 'ul'}>`);
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4} |\s*\||\s*([-*]|\d+[.)]) )/.test(lines[i])) para.push(lines[i++].trim());
    if (!para.length) para.push(lines[i++].trim());
    out.push(`<p>${inline(para.join(' '))}</p>`);
  }
  return out.join('\n');
}
