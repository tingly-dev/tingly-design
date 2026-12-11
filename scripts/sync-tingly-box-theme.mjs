#!/usr/bin/env node
// Copy Tingly Box's UI pieces into packages/ui (@dc/ui). The copy and its manifest live in the
// package; this entry point stays for the docs that name it.
//
//   node scripts/sync-tingly-box-theme.mjs ../tingly-box
//
// See packages/ui/README.md.
import '../packages/ui/scripts/sync-tingly-box.mjs';
