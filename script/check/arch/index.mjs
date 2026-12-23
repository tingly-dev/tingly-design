import { graph } from './graph.mjs';
import { portalStatic } from './rules/portal.mjs';
import { kindLazy } from './rules/kinds.mjs';
import { browserSafe } from './rules/browser.mjs';
import { workspaceDeclared } from './rules/workspace.mjs';
import { sdkPublic } from './rules/sdk.mjs';
import { budgetWarnings } from './rules/budget.mjs';
import { readFileSync } from 'node:fs';

const data = await graph();
const errors = new Set();
function fail(rule, chain, reason) {
  errors.add(`[${rule}] ${chain.join(' -> ')}: ${reason}`);
}
for (const check of [portalStatic, kindLazy, browserSafe, workspaceDeclared, sdkPublic]) check(data, fail);
for (const error of errors) console.error(error);
for (const warning of budgetWarnings(JSON.parse(readFileSync(new URL('./budget.json', import.meta.url), 'utf8')))) console.warn(warning);
console.log(`Architecture: ${data.workspaces.size} workspaces, ${data.edges.size} graph nodes, ${errors.size} errors`);
if (errors.size) process.exitCode = 1;
