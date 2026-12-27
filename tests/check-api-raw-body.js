#!/usr/bin/env node
'use strict';

// Checks that a request body given as text goes out as written: Playwright
// sends a string that is not valid JSON under application/json as a JSON
// string ("{not valid json}" in quotes), so a test of an API's answer to a
// malformed body would never send one.
// - a malformed JSON body, and a JSON string, reach the server as written,
//   from the API steps and from the short-form REST steps;
// - a text body with no Content-Type still goes out as a form body, and an
//   object body as JSON.
//
// The requests go to a local server that keeps what it received.
//
// Usage: node tests/check-api-raw-body.js   (npm run test:api-raw-body)

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'varbase-e2e-api-raw-body-'));
const report = path.join(tmp, 'raw-body.json');
const config = path.join(tmp, 'cucumber.js');
const feature = path.join(tmp, 'raw-body.feature');
const cucumber = path.join(ROOT, 'node_modules', '@cucumber', 'cucumber');

const JSON_TYPE = 'application/json';
const FORM_TYPE = 'application/x-www-form-urlencoded';
// name, the step (long or short form), the header set before it, the body
// given, and what the server must receive.
const CASES = [
  { path: '/malformed', type: JSON_TYPE, body: '{not valid json}', gets: { type: JSON_TYPE, body: '{not valid json}' } },
  { path: '/string', type: JSON_TYPE, body: '"abc"', gets: { type: JSON_TYPE, body: '"abc"' } },
  { path: '/object', type: '', body: '{"name": "Sample"}', gets: { type: JSON_TYPE, body: '{"name":"Sample"}' } },
  { path: '/form', type: '', body: 'name=Sample&role=editor', gets: { type: FORM_TYPE, body: 'name=Sample&role=editor' } },
  { path: '/rest-malformed', rest: true, type: JSON_TYPE, body: '{not valid json}', gets: { type: JSON_TYPE, body: '{not valid json}' } },
  { path: '/rest-spacing', rest: true, type: JSON_TYPE, body: '{ "name": "Sample" }', gets: { type: JSON_TYPE, body: '{ "name": "Sample" }' } },
];

const lines = ['Feature: A text body sent as written', ''];
for (const c of CASES) {
  lines.push(`  Scenario: ${c.path}`);
  if (c.rest) {
    lines.push(`    Given a REST header "Content-Type" with value "${c.type}"`);
    lines.push(`     When I send a REST "POST" request to "${c.path}" with body:`);
  } else {
    lines.push('    Given the API base URL is "/"');
    if (c.type) lines.push(`      And I set the header "Content-Type" to "${c.type}"`);
    lines.push(`     When I send a POST request to "${c.path}" with body:`);
  }
  lines.push('      """', `      ${c.body}`, '      """', '');
}
fs.writeFileSync(feature, lines.join('\n'));

const received = {};
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', () => {
    received[req.url] = { type: req.headers['content-type'] || '', body: Buffer.concat(chunks).toString('utf8') };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{}');
  });
});
server.listen(0, '127.0.0.1', () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  const defaults = require(path.join(ROOT, 'cucumber.js')).default;
  const world = JSON.parse(JSON.stringify(defaults.worldParameters));
  world.launchUrl = base;
  fs.writeFileSync(config, 'module.exports = { default: ' + JSON.stringify({
    requireModule: defaults.requireModule,
    require: defaults.require,
    paths: [feature],
    format: [`json:${report}`],
    worldParameters: world,
  }) + ' };');
  const env = Object.assign({ SLOW_MO: '0' }, process.env, {
    LAUNCH_URL: base,
    VARBASE_E2E_REPORT_DISABLE: '1',
    VARBASE_E2E_VIDEO: 'off',
    VARBASE_E2E_JS_ERROR_MODE: 'off',
    VARBASE_E2E_SCREENSHOT_ON_FAILED: 'false',
  });
  const run = spawn(process.execPath, [path.join(cucumber, 'bin', 'cucumber.js'), '--config', path.relative(ROOT, config)], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env,
  });
  let output = '';
  run.stdout.on('data', (chunk) => { output += chunk; });
  run.stderr.on('data', (chunk) => { output += chunk; });
  const timer = setTimeout(() => run.kill('SIGKILL'), 180000);
  run.on('exit', () => {
    clearTimeout(timer);
    server.close();
    finish(output);
  });
});

function finish(output) {
  const strip = (text) => String(text || '').replace(/\u001b\[[0-9;]*m/g, '');
  const problems = [];
  for (const c of CASES) {
    const got = received[c.path];
    if (!got) problems.push(`${c.path}: the server received no request`);
    else if (got.type !== c.gets.type || got.body !== c.gets.body) problems.push(`${c.path}: sent as ${got.type || 'no type'} ${got.body}, expected ${c.gets.type} ${c.gets.body}`);
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  if (problems.length) {
    console.error('Text bodies:\n  - ' + problems.join('\n  - '));
    if (!Object.keys(received).length) console.error(strip(output).slice(-1500));
    process.exit(1);
  }
  console.log('A text body reaches the server as written, malformed JSON and a JSON string too; an object body is sent as JSON, and a text with no Content-Type as a form body.');
}
