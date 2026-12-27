#!/usr/bin/env node
'use strict';

// Checks that "I am a logged in user with …" passes only when the site logged
// the user in. A small site answers the log-in form as a CMS does: it sends a
// right login on to another page, and shows the form again for a refused one.
// A refused login must fail the step with the user, what the site said, the
// address of the page and a hint, and must not print the password.
//
// It serves its own page: no other server is needed.
//
// Usage: node tests/check-login.js   (npm run test:login)

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'varbase-e2e-login-'));
const report = path.join(tmp, 'login.json');
const config = path.join(tmp, 'cucumber.js');
const feature = path.join(tmp, 'login.feature');
const cucumber = path.join(ROOT, 'node_modules', '@cucumber', 'cucumber');

const PASSWORD = 'right-password';
const WRONG = 'wrong-password';
const UNKNOWN = 'Unrecognized username or password.';

const form = (message) => `<!DOCTYPE html><html><head><title>Log in</title></head><body><h1>Log in</h1>
  ${message ? `<div class="messages messages--error" role="alert">${message}</div>` : ''}
  <form id="user-login-form" action="/user/login" method="post">
    <label for="edit-name">Username</label><input id="edit-name" name="name" type="text">
    <label for="edit-pass">Password</label><input id="edit-pass" name="pass" type="password">
    <input name="form_id" type="hidden" value="user_login_form">
    <input id="edit-submit" type="submit" value="Log in">
  </form></body></html>`;

const site = http.createServer((request, response) => {
  const html = (body) => { response.writeHead(200, { 'Content-Type': 'text/html' }); response.end(body); };
  if (request.method !== 'POST') {
    // The form opens with an old message: only the answer to the submit counts.
    if (request.url === '/user/login') return html(form('Log in to see this page.'));
    return html('<!DOCTYPE html><title>Account</title><h1>Welcome back</h1>');
  }
  let body = '';
  request.on('data', (chunk) => { body += chunk; });
  request.on('end', () => {
    const sent = new URLSearchParams(body);
    const name = sent.get('name');
    if (name === 'silent') return html(form(''));
    if (sent.get('pass') !== PASSWORD) return html(form(UNKNOWN));
    // A slow site: the submitted form stays on the page for a while.
    return setTimeout(() => { response.writeHead(303, { Location: '/user/2' }); response.end(); }, name === 'slow' ? 2000 : 0);
  });
});

const users = {
  Editor: { username: 'editor', password: PASSWORD },
  'Slow editor': { username: 'slow', password: PASSWORD },
  'Wrong password': { username: 'editor', password: WRONG },
  'No message': { username: 'silent', password: WRONG },
};

// name of the user → what the failure must say; null when the step must pass.
const expected = {
  Editor: null,
  'Slow editor': null,
  'Wrong password': ['The user "Wrong password" could not log in as "editor".', UNKNOWN, 'Page: ', 'Hint: '],
  'No message': ['The user "No message" could not log in as "silent".', 'the log-in form is still on the page', 'Page: ', 'Hint: '],
};

fs.writeFileSync(feature, ['Feature: Log in', ''].concat(Object.keys(users).map((user) =>
  `  Scenario: ${user}\n    Given I am a logged in user with the "${user}" user\n`)).join('\n'));

function check() {
  const problems = [];
  if (!fs.existsSync(report) || !fs.readFileSync(report, 'utf8').trim()) return ['The run wrote no report: cucumber-js did not start.'];
  const found = {};
  for (const f of JSON.parse(fs.readFileSync(report, 'utf8'))) for (const scenario of f.elements || []) found[scenario.name] = scenario;
  for (const [user, wanted] of Object.entries(expected)) {
    const step = ((found[user] || {}).steps || []).find((s) => !s.hidden);
    if (!step) { problems.push(`"${user}" did not run.`); continue; }
    const message = String(step.result.error_message || '');
    if (step.result.status !== (wanted ? 'failed' : 'passed')) problems.push(`"${user}": the step ${step.result.status}, it must have ${wanted ? 'failed' : 'passed'}. ${message.split('\n')[0]}`);
    for (const text of wanted || []) if (!message.includes(text)) problems.push(`"${user}": the failure does not say "${text}":\n      ${message}`);
    if (message.includes(WRONG)) problems.push(`"${user}": the failure prints the password.`);
  }
  return problems;
}

site.listen(0, '127.0.0.1', () => {
  const base = require(path.join(ROOT, 'cucumber.js')).default;
  fs.writeFileSync(config, 'module.exports = { default: ' + JSON.stringify({
    requireModule: base.requireModule,
    require: base.require,
    paths: [feature],
    format: [`json:${report}`],
    worldParameters: { launchUrl: `http://127.0.0.1:${site.address().port}`, users },
  }) + ' };');
  const run = spawn(process.execPath, [path.join(cucumber, 'bin', 'cucumber.js'), '--config', path.relative(ROOT, config)], {
    cwd: ROOT,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: Object.assign({ SLOW_MO: '0' }, process.env, { LAUNCH_URL: '', VARBASE_E2E_REPORT_DISABLE: '1', VARBASE_E2E_VIDEO: 'off', VARBASE_E2E_JS_ERROR_MODE: 'off', VARBASE_E2E_SCREENSHOT_DIR: path.join(tmp, 'screenshots') }),
  });
  run.on('close', () => {
    site.close();
    const problems = check();
    fs.rmSync(tmp, { recursive: true, force: true });
    if (problems.length) {
      console.error('Log in:\n  - ' + problems.join('\n  - '));
      process.exit(1);
    }
    console.log('Log in: the step passes for a user the site logged in, and fails with what the site said for a refused one.');
  });
});
