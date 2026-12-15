// Builds backend/Code.gs from backend/Code.src.gs: inlines the shared survey logic and the starter survey.
// Run from the repo root: node scripts/build-gs.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const src = readFileSync('backend/Code.src.gs', 'utf8');
const core = readFileSync('app/src/survey/core.js', 'utf8').replace(/^export /gm, '');
const starter = JSON.stringify(JSON.parse(readFileSync('app/src/surveys/yellowSignup.json', 'utf8')), null, 2);

if (!src.includes('//@@CORE@@') || !src.includes('//@@STARTER@@')) throw new Error('Markers missing in Code.src.gs');
const out = src
  .replace('GENERATED FILE NOTICE: Code.gs is built', 'DO NOT EDIT Code.gs DIRECTLY. It is built')
  .replace('//@@CORE@@', () => core.trim())
  .replace('//@@STARTER@@', () => starter);
writeFileSync('backend/Code.gs', out);
console.log('Wrote backend/Code.gs (' + out.length + ' chars)');
