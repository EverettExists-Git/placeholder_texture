import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

// The LAN host and the downloadable game both expect a single HTML file.
// Inline local dependencies at release time, not in the editable sources.
async function bundle(entry) {
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    loader: { '.mp3': 'dataurl', '.png': 'dataurl', '.ttf': 'dataurl', '.py': 'text' },
  });
  return result.outputFiles[0].text;
}

const template = await readFile('src/index.html', 'utf8');
const favicon = await readFile('assets/images/favicon.png');
const inserts = {
  favicon: `data:image/png;base64,${favicon.toString('base64')}`,
  styles: await bundle('src/styles.css'),
  game: await bundle('src/menu.js'),
};
await mkdir('dist', { recursive: true });
await writeFile('dist/index.html', template.replace(/\{\{(\w+)\}\}/g, (_, key) => inserts[key]));
