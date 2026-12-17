import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');
const pub = path.join(root, 'public');
const dist = path.join(root, 'dist');
await fs.mkdir(dist, { recursive: true });

let html = await fs.readFile(path.join(pub, 'index.html'), 'utf8');
const css = await fs.readFile(path.join(pub, 'styles.css'), 'utf8');
const core = await fs.readFile(path.join(pub, 'core.js'), 'utf8');
const bank = await fs.readFile(path.join(pub, 'question_bank.js'), 'utf8');
const app = await fs.readFile(path.join(pub, 'app.js'), 'utf8');
const icon = await fs.readFile(path.join(pub, 'icons', 'icon-192.png'));
const iconData = 'data:image/png;base64,' + icon.toString('base64');

function safeScript(source) {
  return source.replace(/<\/script/gi, '<\\/script');
}

html = html
  .replace(/\s*<link rel="manifest"[^>]*>/, '')
  .replace(/<link rel="icon"[^>]*>/, `<link rel="icon" type="image/png" href="${iconData}">`)
  .replace(/<link rel="apple-touch-icon"[^>]*>/, `<link rel="apple-touch-icon" href="${iconData}">`)
  .replace(/\s*<link rel="stylesheet" href="\.\/styles\.css">/, `\n  <style>\n${css}\n  </style>`)
  .replace(/\s*<script src="\.\/core\.js"><\/script>/, `\n  <script>\n${safeScript(core)}\n  </script>`)
  .replace(/\s*<script src="\.\/question_bank\.js"><\/script>/, `\n  <script>\n${safeScript(bank)}\n  </script>`)
  .replace(/\s*<script src="\.\/app\.js"><\/script>/, `\n  <script>\n${safeScript(app)}\n  </script>`);

const outPath = path.join(dist, '侵权法复习助手-离线版.html');
await fs.writeFile(outPath, html, 'utf8');
console.log('Wrote', outPath, (await fs.stat(outPath)).size, 'bytes');
