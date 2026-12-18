import { graph } from './graph.mjs';
import { portalStatic } from './rules/portal.mjs';
import { kindLazy } from './rules/kinds.mjs';
import { browserSafe } from './rules/browser.mjs';
import { workspaceDeclared } from './rules/workspace.mjs';
import { sdkPublic } from './rules/sdk.mjs';

const data = await graph();
const errors = new Set();
function fail(rule, chain, reason) {
  errors.add(`[${rule}] ${chain.join(' -> ')}: ${reason}`);
}
for (const check of [portalStatic, kindLazy, browserSafe, workspaceDeclared, sdkPublic]) check(data, fail);
for (const error of errors) console.error(error);
console.log(`Architecture: ${data.workspaces.size} workspaces, ${data.edges.size} graph nodes, ${errors.size} errors`);
if (errors.size) process.exitCode = 1;
