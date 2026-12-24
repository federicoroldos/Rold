// Looks for names that don't exist, unused code and the like, in every script of the project.
//   cd tests && npm install && node lint.mjs
// The functions of js/page.js, and every one handed to inject / injectAt / executeScript, run inside a web page,
// where nothing else of its file exists: each is also checked on its own. A name that is only defined
// outside it doesn't fail until that page is read, so the other tests may not notice.
import fs from 'node:fs';
import path from 'node:path';
import { Linter } from 'eslint';
import globals from 'globals';
import { REPO } from './browser.mjs';

const read = (f) => fs.readFileSync(path.join(REPO, f), 'utf8').replace(/\r/g, '');
const list = (dir) => fs.readdirSync(path.join(REPO, dir)).filter((f) => /\.m?js$/.test(f)).map((f) => `${dir}/${f}`);
const app = ['background.js', ...list('js')];
const files = [...app, ...list('native'), ...list('tests'), ...list('tests/e2e'), ...list('tests/unit')];
const linter = new Linter();
let found = 0;
const check = (code, name, options) => {
  for (const m of linter.verify(code, options)) { found++; console.log(`${name}:${m.line} ${m.message}`); }
};
const names = { ...globals.browser, ...globals.node, ...globals.webextensions, ...globals.worker };
for (const f of files) check(read(f), f, {
  languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: names },
  rules: { 'no-undef': 2, 'no-unused-vars': [2, { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true, varsIgnorePattern: '^_$' }], 'no-const-assign': 2, 'no-dupe-keys': 2, 'no-unreachable': 2, 'no-redeclare': 2, 'no-use-before-define': [2, { functions: false, classes: false, variables: false }] },
});

const all = app.map(read).join('\n');
let injected = 0;
for (const f of app) {
  for (const [, code, name] of read(f).matchAll(/^(?:export )?((?:async )?function (\w+)\([\s\S]*?\n\})/gm)) {
    if (f !== 'js/page.js' && !new RegExp(`(?:func: |inject(?:At|\\w*)?\\((?:[^()]|\\([^()]*\\))*, )${name}\\b`).test(all)) continue;
    injected++;
    check(code, `${f} ${name} (runs in the page)`, { languageOptions: { ecmaVersion: 'latest', sourceType: 'script', globals: { ...globals.browser, chrome: true } }, rules: { 'no-undef': 2 } });
  }
}
console.log(`${files.length} files and ${injected} page functions looked at: ${found ? `${found} problems` : 'nothing wrong'}`);
process.exit(found ? 1 : 0);
