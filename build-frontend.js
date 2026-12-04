const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const root = __dirname;
const srcJsx = path.join(root, 'src', 'app.jsx');
const inputCss = path.join(root, 'src', 'input.css');
const outJs = path.join(root, 'public', 'app.bundle.js');
const outCss = path.join(root, 'public', 'app.css');

console.log('[1/4] Compilando src/app.jsx para Chromium 69 (esbuild)...');
execSync(
  `npx --yes esbuild "${srcJsx}" --bundle --minify --format=iife --loader:.jsx=jsx --target=chrome69 --outfile="${outJs}"`,
  { cwd: root, stdio: 'inherit' }
);

console.log('[2/4] Verificando sintaxis JS del bundle...');
execSync(`node --check "${outJs}"`, { cwd: root, stdio: 'inherit' });
const jsContent = fs.readFileSync(outJs, 'utf8');
if (/\?\./.test(jsContent)) {
  console.warn('[AVISO] Se detectó patrón "?." en el bundle (puede ser string literal, verificar si aparece en código).');
}

console.log('[3/4] Generando Tailwind CSS estático (tailwindcss@3.4.17)...');
execSync(
  `npx --yes tailwindcss@3.4.17 -i "${inputCss}" -o "${outCss}" --content "./public/index.html,./src/app.jsx" --minify`,
  { cwd: root, stdio: 'inherit' }
);

console.log('[4/4] Aplicando fallbacks para Chromium 69 (Samsung Tizen 5.5)...');
let css = fs.readFileSync(outCss, 'utf8');

// 1. Eliminar :where(...) para que Chromium 69 aplique Preflight (evita botones con fondo blanco buttonface)
css = css.replace(/\[hidden\]:where\(:not\(\[hidden=until-found\]\)\)/g, '[hidden]');
while (/:where\(/.test(css)) {
  const nextCss = css.replace(/:where\(((?:[^()]+|\([^()]*\))*)\)/g, '$1');
  if (nextCss === css) break;
  css = nextCss;
}
css = css.replace(
  /button,input\[type=button\],input\[type=reset\],input\[type=submit\]\{([^}]*)\}/g,
  'button,input[type=button],input[type=reset],input[type=submit]{-webkit-appearance:none;appearance:none;background-color:transparent;background-image:none;border-color:transparent}'
);

// 2. Convertir sintaxis CSS Color 4 rgb(R G B / A) a rgba(R,G,B,A) compatible con Chromium 69
css = css.replace(/rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*\/\s*(var\([^)]+\)|[^)]+)\s*\)/g, 'rgba($1,$2,$3,$4)');

// 3. Prefijo -webkit-backdrop-filter para blur en WebKit/Chromium antiguo
css = css.replace(/([;{])backdrop-filter:([^;}]+)/g, '$1-webkit-backdrop-filter:$2;backdrop-filter:$2');

// 4. Reemplazar inset:0 / inset:0px por top/right/bottom/left
css = css.replace(/inset:0px(?=[;}])/g, 'top:0px;right:0px;bottom:0px;left:0px');
css = css.replace(/inset:0(?=[;}])/g, 'top:0;right:0;bottom:0;left:0');

// Validar que no queden reglas incompatibles criticas
if (/:where\(/.test(css)) {
  throw new Error('Quedaron ocurrencias de :where( en public/app.css');
}
if (/rgb\(\s*\d+\s+\d+\s+\d+\s*\//.test(css)) {
  throw new Error('Quedaron ocurrencias de rgb(R G B / A) en public/app.css');
}

const chrome69Fallback = `
@supports not (aspect-ratio: 1 / 1) {
  .aspect-video { height: 220px; min-height: 200px; }
  .flex.gap-1 > * + * { margin-left: 0.25rem; }
  .flex.gap-1\\.5 > * + * { margin-left: 0.375rem; }
  .flex.gap-2 > * + * { margin-left: 0.5rem; }
  .flex.gap-2\\.5 > * + * { margin-left: 0.625rem; }
  .flex.gap-3 > * + * { margin-left: 0.75rem; }
  .flex.gap-4 > * + * { margin-left: 1rem; }
  .flex.gap-5 > * + * { margin-left: 1.25rem; }
  .flex.gap-6 > * + * { margin-left: 1.5rem; }
  .flex.gap-8 > * + * { margin-left: 2rem; }
  .flex-col.gap-1 > * + * { margin-left: 0; margin-top: 0.25rem; }
  .flex-col.gap-1\\.5 > * + * { margin-left: 0; margin-top: 0.375rem; }
  .flex-col.gap-2 > * + * { margin-left: 0; margin-top: 0.5rem; }
  .flex-col.gap-2\\.5 > * + * { margin-left: 0; margin-top: 0.625rem; }
  .flex-col.gap-3 > * + * { margin-left: 0; margin-top: 0.75rem; }
  .flex-col.gap-4 > * + * { margin-left: 0; margin-top: 1rem; }
  .flex-col.gap-5 > * + * { margin-left: 0; margin-top: 1.25rem; }
  .flex-col.gap-6 > * + * { margin-left: 0; margin-top: 1.5rem; }
  .flex-col.gap-8 > * + * { margin-left: 0; margin-top: 2rem; }
}
`.trim();

css = css + '\n' + chrome69Fallback + '\n';
fs.writeFileSync(outCss, css, 'utf8');

console.log(
  `[LISTO] app.bundle.js=${fs.statSync(outJs).size} bytes | app.css=${fs.statSync(outCss).size} bytes`
);
