'use strict';
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { Writable } = require('node:stream');
const { Client } = require('pg');

async function askPassword() {
  if (!process.stdin.isTTY) throw Object.assign(new Error(), { code: 'INTERACTIVE_TERMINAL_REQUIRED' });
  let muted = true;
  const output = new Writable({ write(chunk, encoding, done) { if (!muted) process.stdout.write(chunk, encoding); done(); } });
  const rl = readline.createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  process.stdout.write('Supabase DATABASE password (hidden): ');
  try {
    return await new Promise((resolve, reject) => {
      rl.once('SIGINT', () => reject(Object.assign(new Error(), { code: 'CANCELLED' })));
      rl.question('', resolve);
    });
  } finally { muted = false; rl.close(); process.stdout.write('\n'); }
}

async function main() {
  const configFile = path.join(__dirname, '..', '.env.cloud-check.json');
  const config = fs.existsSync(configFile) ? JSON.parse(fs.readFileSync(configFile, 'utf8')) : {};
  const connectionUrl = process.env.DATABASE_URL || config.url;
  if (!connectionUrl) throw Object.assign(new Error(), { code: 'DATABASE_URL_REQUIRED' });
  const url = new URL(connectionUrl);
  const user = decodeURIComponent(url.username);
  const project = user.match(/^postgres\.([a-z]{20})$/)?.[1];
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !project || !url.hostname.endsWith('.pooler.supabase.com')) {
    throw Object.assign(new Error(), { code: 'SUPABASE_POOLER_URL_REQUIRED' });
  }
  console.log('Read-only Supabase connection check. No password is stored; no data is changed.');
  let password = await askPassword();
  let ca = process.env.PG_SSL_CA?.replace(/\\n/g, '\n');
  if (!ca) {
    const response = await fetch('https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt', { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw Object.assign(new Error(), { code: 'CERTIFICATE_DOWNLOAD_FAILED' });
    ca = await response.text();
  }
  const results = [];
  const routes = [
    { label: 'DIRECT', host: `db.${project}.supabase.co`, port: 5432, user: 'postgres' },
    { label: 'SESSION_POOLER', host: url.hostname, port: 5432, user },
    { label: 'TRANSACTION_POOLER', host: url.hostname, port: 6543, user }
  ];
  for (const route of routes) {
    const client = new Client({
      host: route.host, port: route.port, user: route.user, password,
      database: decodeURIComponent(url.pathname.slice(1)), connectionTimeoutMillis: 8000,
      statement_timeout: 8000, ssl: { rejectUnauthorized: true, ca }
    });
    client.on('error', () => {});
    try {
      await client.connect();
      await client.query('SELECT 1');
      console.log(route.label + ': OK');
      results.push({ route: route.label, ok: true });
    } catch (error) {
      // Avoid printing driver errors, connection URLs or supplied credentials.
      const code = /^[A-Z0-9_]+$/.test(error.code || '') ? error.code : 'CONNECTION_FAILED';
      console.log(route.label + ': ' + code);
      results.push({ route: route.label, ok: false, code });
    } finally { await client.end().catch(() => {}); }
  }
  password = '';
  if (results[0].ok && !results.slice(1).some(r => r.ok)) console.log('Direct login works; investigate the Supabase pooler. Keep the current password.');
  else if (results.slice(1).some(r => r.ok)) console.log('Pooler login works. Render settings can be checked against this result.');
  else console.log('No route succeeded. A direct network failure does not prove a password mismatch.');
}
main().catch(error => {
  const code = /^[A-Z0-9_]+$/.test(error.code || '') ? error.code : 'CHECK_FAILED';
  console.error('Connection check stopped:', code);
  process.exitCode = 1;
});
