'use strict';

/**
 * Mail service with three transports:
 *   console — prints the email to the server log (default, zero setup)
 *   file    — writes .eml files into data/outbox (great for demos)
 *   smtp    — real SMTP over implicit TLS (465) or STARTTLS (587),
 *             implemented with Node's built-in net/tls modules
 *
 * In development the verification code is also returned in the API response
 * so the demo flow works without any mail configuration at all.
 */
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const tls = require('node:tls');
const crypto = require('node:crypto');
const config = require('../config');
const logger = require('../lib/logger');

const SMTP_TIMEOUT_MS = 20_000;

function base64(str) {
  return Buffer.from(str, 'utf8').toString('base64');
}

function wrap76(str) {
  return str.replace(/(.{76})/g, '$1\r\n');
}

/** "UniDrive <no-reply@example.com>" → "no-reply@example.com" */
function bareAddress(value) {
  const raw = String(value || '').trim();
  const angled = /<([^>]+)>/.exec(raw);
  return (angled ? angled[1] : raw).trim();
}

function domainOf(address) {
  const at = address.lastIndexOf('@');
  return at === -1 ? 'unidrive.local' : address.slice(at + 1);
}

function buildMessage({ to, subject, text, html }) {
  const boundary = 'unidrive-' + crypto.randomBytes(12).toString('hex');
  const from = config.mail.from;
  const headers = [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${domainOf(bareAddress(from))}>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ].join('\r\n');

  const body = [
    `--${boundary}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap76(base64(text)),
    `--${boundary}`,
    'Content-Type: text/html; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap76(base64(html)),
    `--${boundary}--`,
    '',
  ].join('\r\n');

  return headers + '\r\n\r\n' + body;
}

/* ----------------------------- transports ------------------------------ */

async function sendConsole({ to, subject, text }) {
  const line = '='.repeat(64);
  process.stdout.write(
    `\n${line}\n📧  UniDrive email (console transport)\nTo:      ${to}\nSubject: ${subject}\n${line}\n${text}\n${line}\n\n`
  );
}

async function sendFile({ to, subject, text, html }) {
  const dir = config.mail.outboxDir;
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeTo = to.replace(/[^a-zA-Z0-9@._-]/g, '_');
  const file = path.join(dir, `${stamp}-${safeTo}.eml`);
  fs.writeFileSync(file, buildMessage({ to, subject, text, html }), 'utf8');
  logger.info('email written to outbox', { file, to, subject });
}

/**
 * Minimal but correct SMTP client.
 *
 * Flow: greeting → EHLO → (STARTTLS → EHLO) → AUTH LOGIN → MAIL FROM →
 *       RCPT TO → DATA → QUIT.
 *
 * Multi-line EHLO replies are parsed as a block so capabilities advertised on
 * continuation lines (notably STARTTLS) are actually detected.
 */
function smtpSend({ to, subject, text, html }) {
  const { host, port, secure, user, pass, rejectUnauthorized } = config.mail.smtp;
  if (!host) return Promise.reject(new Error('SMTP_HOST is not configured'));

  const message = buildMessage({ to, subject, text, html });
  const fromAddr = bareAddress(config.mail.from);
  const rcpt = bareAddress(to);
  const servername = net.isIP(host) ? undefined : host;

  return new Promise((resolve, reject) => {
    let socket = null;
    let buffer = '';
    let replyLines = [];
    let phase = 'greeting';
    let finished = false;
    let tlsActive = !!secure;

    const timer = setTimeout(() => fail(new Error('SMTP connection timed out')), SMTP_TIMEOUT_MS);

    function fail(err) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try { socket && socket.destroy(); } catch { /* noop */ }
      reject(err);
    }

    function succeed() {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try { socket.end(); } catch { /* noop */ }
      resolve();
    }

    function write(line) {
      socket.write(line + '\r\n');
    }

    function ehlo() {
      const name = String(config.appName || 'unidrive').replace(/[^A-Za-z0-9.-]+/g, '-').slice(0, 63);
      write(`EHLO ${name}`);
    }

    function beginAuthOrMail() {
      if (user) {
        write('AUTH LOGIN');
        phase = 'authUser';
      } else {
        write(`MAIL FROM:<${fromAddr}>`);
        phase = 'mailFrom';
      }
    }

    function attach(sock) {
      socket = sock;
      socket.on('data', onData);
      socket.on('error', (err) => fail(err));
      socket.on('close', () => {
        if (!finished) fail(new Error('SMTP connection closed unexpectedly'));
      });
    }

    function onData(chunk) {
      buffer += chunk.toString('utf8');
      let idx;
      while ((idx = buffer.indexOf('\r\n')) !== -1) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        handleLine(line);
        if (finished) return;
      }
    }

    function handleLine(line) {
      const m = /^(\d{3})([ -])(.*)$/.exec(line);
      if (!m) return;
      replyLines.push(m[3]);
      if (m[2] === '-') return; // continuation: keep collecting
      const lines = replyLines;
      replyLines = [];
      dispatch(m[1], lines);
    }

    function dispatch(code, lines) {
      const textLine = lines.join(' ').trim();
      const positive = code[0] === '2' || code === '334' || code === '354';
      if (!positive) {
        fail(new Error(`SMTP ${code}: ${textLine || 'unexpected reply'}`));
        return;
      }

      switch (phase) {
        case 'greeting':
          if (code !== '220') return fail(new Error(`SMTP greeting failed: ${code} ${textLine}`));
          ehlo();
          phase = 'ehlo';
          break;

        case 'ehlo': {
          if (code !== '250') return fail(new Error(`SMTP EHLO failed: ${code} ${textLine}`));
          const caps = lines.map((l) => l.trim().toUpperCase());
          const offersStartTls = caps.some((c) => c === 'STARTTLS' || c.startsWith('STARTTLS '));
          if (!tlsActive && offersStartTls) {
            write('STARTTLS');
            phase = 'starttls';
          } else {
            beginAuthOrMail();
          }
          break;
        }

        case 'starttls': {
          if (code !== '220') return fail(new Error(`SMTP STARTTLS refused: ${code} ${textLine}`));
          // Detach the plaintext reader before wrapping the socket.
          const raw = socket;
          raw.removeListener('data', onData);
          raw.removeAllListeners('error');
          raw.removeAllListeners('close');
          buffer = '';
          const secured = tls.connect({ socket: raw, servername, rejectUnauthorized }, () => {});
          tlsActive = true;
          attach(secured);
          ehlo();
          phase = 'ehlo2';
          break;
        }

        case 'ehlo2':
          if (code !== '250') return fail(new Error(`SMTP EHLO failed after TLS: ${code} ${textLine}`));
          beginAuthOrMail();
          break;

        case 'authUser':
          if (code !== '334') return fail(new Error(`SMTP AUTH rejected: ${code} ${textLine}`));
          write(base64(user));
          phase = 'authPass';
          break;

        case 'authPass':
          if (code !== '334') return fail(new Error(`SMTP AUTH rejected: ${code} ${textLine}`));
          write(base64(pass));
          phase = 'authDone';
          break;

        case 'authDone':
          if (code !== '235') return fail(new Error(`SMTP authentication failed: ${code} ${textLine}`));
          write(`MAIL FROM:<${fromAddr}>`);
          phase = 'mailFrom';
          break;

        case 'mailFrom':
          if (code !== '250') return fail(new Error(`SMTP MAIL FROM failed: ${code} ${textLine}`));
          write(`RCPT TO:<${rcpt}>`);
          phase = 'rcptTo';
          break;

        case 'rcptTo':
          if (code !== '250' && code !== '251') return fail(new Error(`SMTP RCPT TO failed: ${code} ${textLine}`));
          write('DATA');
          phase = 'data';
          break;

        case 'data':
          if (code !== '354') return fail(new Error(`SMTP DATA rejected: ${code} ${textLine}`));
          socket.write(message + '\r\n.\r\n');
          phase = 'body';
          break;

        case 'body':
          if (code !== '250') return fail(new Error(`SMTP message rejected: ${code} ${textLine}`));
          write('QUIT');
          succeed();
          break;

        default:
          break;
      }
    }

    const initial = secure
      ? tls.connect({ host, port, servername, rejectUnauthorized }, () => {})
      : net.connect({ host, port }, () => {});
    attach(initial);
  });
}

/* ------------------------------- API ---------------------------------- */

/**
 * Delivers a message using the configured transport and reports how it went.
 *
 * Returns { transport, delivered } where `delivered` is true only when the
 * message actually left the process towards a mail server. The API uses this
 * to tell the client honestly whether to wait for an email or read the code
 * off the screen.
 */
async function send({ to, subject, text, html }) {
  const payload = { to, subject, text, html: html || `<pre>${text}</pre>` };
  switch (config.mail.transport) {
    case 'smtp':
      await smtpSend(payload);
      return { transport: 'smtp', delivered: true };
    case 'file':
      await sendFile(payload);
      return { transport: 'file', delivered: false };
    case 'console':
    default:
      await sendConsole(payload);
      return { transport: 'console', delivered: false };
  }
}

function verificationEmail({ name, code, ttlMinutes }) {
  const subject = 'Your UniDrive verification code';
  const text = [
    `Hi ${name},`,
    '',
    'Welcome to UniDrive — the verified ride-sharing community for FAST-NUCES.',
    '',
    `Your verification code is: ${code}`,
    '',
    `This code expires in ${ttlMinutes} minutes. If you did not request it, you can ignore this email.`,
    '',
    '— The UniDrive Team',
  ].join('\n');
  const html = `
    <div style="font-family:Inter,Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#111827;">
      <h2 style="color:#1F5FAE;margin:0 0 8px;">UniDrive</h2>
      <p style="margin:0 0 16px;color:#374151;">Hi ${name}, welcome to the verified campus ride-sharing community.</p>
      <p style="margin:0 0 8px;color:#374151;">Your verification code is:</p>
      <div style="font-size:32px;font-weight:800;letter-spacing:8px;color:#1F5FAE;background:#EFF6FF;border-radius:10px;padding:16px;text-align:center;">${code}</div>
      <p style="margin:16px 0 0;color:#6B7280;font-size:13px;">This code expires in ${ttlMinutes} minutes. If you did not request it, you can ignore this email.</p>
    </div>`;
  return { to: null, subject, text, html };
}

function passwordResetEmail({ name, code, ttlMinutes }) {
  const subject = 'Reset your UniDrive password';
  const text = [
    `Hi ${name},`,
    '',
    'We received a request to reset your UniDrive password.',
    '',
    `Your reset code is: ${code}`,
    '',
    `This code expires in ${ttlMinutes} minutes. If you did not request a reset, no action is needed.`,
    '',
    '— The UniDrive Team',
  ].join('\n');
  const html = `
    <div style="font-family:Inter,Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#111827;">
      <h2 style="color:#1F5FAE;margin:0 0 8px;">Reset your password</h2>
      <p style="margin:0 0 8px;color:#374151;">Hi ${name}, use the code below to choose a new password:</p>
      <div style="font-size:32px;font-weight:800;letter-spacing:8px;color:#1F5FAE;background:#EFF6FF;border-radius:10px;padding:16px;text-align:center;">${code}</div>
      <p style="margin:16px 0 0;color:#6B7280;font-size:13px;">This code expires in ${ttlMinutes} minutes.</p>
    </div>`;
  return { to: null, subject, text, html };
}

module.exports = { send, verificationEmail, passwordResetEmail, buildMessage, bareAddress };
