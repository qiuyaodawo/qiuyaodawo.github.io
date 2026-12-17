import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import hljs from 'highlight.js';
import katex from 'katex';
import { Marked } from 'marked';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const postsDir = path.join(rootDir, 'posts');
const writingDir = path.join(rootDir, 'writing');
const indexPath = path.join(rootDir, 'index.html');

function escapeHtml(value) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function parseFrontmatter(raw) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return { meta: {}, body: raw };

  const meta = {};
  for (const line of match[1].split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    meta[key] = val;
  }
  return { meta, body: raw.slice(match[0].length) };
}

function renderMarkdownWithMath(markdownSource) {
  const tokens = [];
  const stash = (html) => {
    const id = `@@MATH_TOKEN_${tokens.length}@@`;
    tokens.push({ id, html });
    return id;
  };

  // Protect fenced code, inline code, and inline SVGs before scanning for $...$ math delimiters.
  const codeTokens = [];
  const stashCode = (text) => {
    const id = `@@CODE_TOKEN_${codeTokens.length}@@`;
    codeTokens.push({ id, text });
    return id;
  };

  let text = markdownSource
    .replace(/```[\s\S]*?```/g, (m) => stashCode(m))
    .replace(/`[^`\r\n]+`/g, (m) => stashCode(m))
    .replace(/<svg[\s\S]*?<\/svg>/gi, (m) => stashCode(m));

  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr) => {
    const rendered = katex.renderToString(expr.trim(), {
      displayMode: true,
      throwOnError: false,
    });
    return `\n\n<div class="math-block">${stash(rendered)}</div>\n\n`;
  });

  text = text.replace(/(?<!\\)\$(?!\s)([^$\r\n]*?[^\s$\\])\$(?!\d)/g, (_, expr) => {
    const rendered = katex.renderToString(expr.trim(), {
      displayMode: false,
      throwOnError: false,
    });
    return stash(rendered);
  });

  for (const { id, text: codeText } of codeTokens) {
    text = text.replace(id, () => codeText);
  }

  const marked = new Marked({
    gfm: true,
    breaks: false,
    renderer: {
      code({ text: code, lang }) {
        const language = lang && hljs.getLanguage(lang) ? lang : null;
        const highlighted = language
          ? hljs.highlight(code, { language }).value
          : escapeHtml(code);
        const langClass = language ? ` language-${escapeHtml(language)}` : '';
        return `<pre><code class="hljs${langClass}">${highlighted}</code></pre>\n`;
      },
    },
  });

  let html = marked.parse(text);
  for (const { id, html: mathHtml } of tokens) {
    html = html.replaceAll(id, () => mathHtml);
  }
  return html;
}

function buildArticleHtml({ title, date, description, bodyHtml }) {
  const safeTitle = escapeHtml(title);
  const safeDesc = escapeHtml(description || `${title} — Yuan`);
  const metaLine = date ? `<p class="article-meta">${escapeHtml(date)}</p>` : '';

  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="description" content="${safeDesc}">
    <title>${safeTitle} — Yuan</title>
    <link rel="icon" href="../../favicon.svg" type="image/svg+xml">
    <link rel="stylesheet" href="../vendor/katex/katex.min.css">
    <link rel="stylesheet" href="../../style.css">
    <script src="../../texture.js" defer></script>
  </head>
  <body>
    <main>
      <nav class="article-nav" aria-label="Breadcrumb">
        <a href="../../index.html">← Yuan</a>
      </nav>
      <article class="prose">
        <header class="article-header">
          <h1><span class="ink-heading">${safeTitle}</span></h1>
          ${metaLine}
        </header>
        ${bodyHtml}
      </article>
      <footer>
        <small>&copy; 2026 Yuan. All rights reserved.</small>
      </footer>
    </main>
  </body>
</html>
`;
}

async function copyKatexAssets() {
  const srcDir = path.join(rootDir, 'node_modules', 'katex', 'dist');
  const destDir = path.join(writingDir, 'vendor', 'katex');
  await fs.mkdir(destDir, { recursive: true });
  await fs.copyFile(path.join(srcDir, 'katex.min.css'), path.join(destDir, 'katex.min.css'));
  await fs.cp(path.join(srcDir, 'fonts'), path.join(destDir, 'fonts'), { recursive: true });
}

async function updateHomepage(posts) {
  const rawIndex = await fs.readFile(indexPath, 'utf8');
  const startMarker = '<!-- writing:start -->';
  const endMarker = '<!-- writing:end -->';
  const startIdx = rawIndex.indexOf(startMarker);
  const endIdx = rawIndex.indexOf(endMarker);
  if (startIdx === -1 || endIdx === -1) return;

  let replacement;
  if (posts.length === 0) {
    replacement = `${startMarker}\n        <p class="muted">No articles yet.</p>\n        ${endMarker}`;
  } else {
    const items = posts
      .map((post) => {
        const desc = post.description || post.date || '';
        const descHtml = desc ? `\n              <span class="item-desc">${escapeHtml(desc)}</span>` : '';
        return `          <li>
            <a class="item-link" href="writing/${encodeURIComponent(post.slug)}/index.html">
              <span class="item-title">${escapeHtml(post.title)}</span>${descHtml}
            </a>
          </li>`;
      })
      .join('\n');
    replacement = `${startMarker}\n        <ul class="item-list">\n${items}\n        </ul>\n        ${endMarker}`;
  }

  const updated =
    rawIndex.slice(0, startIdx) + replacement + rawIndex.slice(endIdx + endMarker.length);
  await fs.writeFile(indexPath, updated, 'utf8');
}

async function main() {
  await fs.mkdir(postsDir, { recursive: true });
  await fs.rm(writingDir, { recursive: true, force: true });
  await fs.mkdir(writingDir, { recursive: true });
  await copyKatexAssets();

  const entries = await fs.readdir(postsDir, { withFileTypes: true });
  const mdFiles = entries.filter((e) => e.isFile() && e.name.endsWith('.md'));

  const posts = [];
  for (const file of mdFiles) {
    const slug = file.name.replace(/\.md$/i, '');
    const raw = await fs.readFile(path.join(postsDir, file.name), 'utf8');
    const { meta, body } = parseFrontmatter(raw);
    const title = meta.title || slug;
    const date = meta.date || '';
    const description = meta.description || '';

    const bodyHtml = renderMarkdownWithMath(body);
    const outDir = path.join(writingDir, slug);
    await fs.mkdir(outDir, { recursive: true });
    await fs.writeFile(
      path.join(outDir, 'index.html'),
      buildArticleHtml({ title, date, description, bodyHtml }),
      'utf8',
    );

    posts.push({ slug, title, date, description });
  }

  posts.sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.slug.localeCompare(b.slug));
  await updateHomepage(posts);
  console.log(`Built ${posts.length} article(s) into writing/.`);
}

main();
