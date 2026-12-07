# Deploying UniDrive — a permanent public link

This guide takes you from a folder on your laptop to a URL like
`https://unidrive.onrender.com` that works for anyone, at any time, even when
your laptop is off.

You will need: a free GitHub account, a free Render account, and about 15
minutes. No credit card is required for either.

---

## Before you start

Check that the app runs locally. In PowerShell, from the project folder:

```
npm start
```

Open `http://localhost:4000` — if the login screen appears, you're ready.
Press `Ctrl + C` to stop it.

> If `npm start` fails, fix that first. Deployment won't work if the app
> doesn't run locally.

---

## Part 1 — Install Git (one time only)

Check whether Git is already installed:

```
git --version
```

If you see a version number, skip to Part 2.

Otherwise download it from **https://git-scm.com/download/win**, run the
installer, and click **Next** through every screen (the defaults are correct).
Then **close and reopen PowerShell** — Git only becomes available to new
terminals.

Verify again with `git --version`.

---

## Part 2 — Put the project on GitHub

GitHub is where Render reads your code from. Think of it as a cloud folder that
Render can access.

### 2.1 Create an empty repository

1. Go to **https://github.com/new**
2. **Repository name:** `unidrive-backend`
3. **Public** (Render's free tier works with private repos too, but public is
   simpler and this is a course project)
4. **Do NOT** tick "Add a README file", "Add .gitignore", or "Choose a license"
   — the project already has these, and an extra README would cause a conflict
5. Click **Create repository**

GitHub now shows a page with setup commands. Leave that tab open.

### 2.2 Upload your project

In PowerShell:

```
cd D:\Downloads\unidrive-backend
git init
git add .
git commit -m "UniDrive campus ride-sharing backend"
git branch -M main
```

Then copy the two lines GitHub shows under **"…or push an existing repository
from the command line"**. They look like this, with your username:

```
git remote add origin https://github.com/YOUR-USERNAME/unidrive-backend.git
git push -u origin main
```

The first `git push` opens a browser window asking you to sign in to GitHub.
Approve it and the push completes.

**What gets uploaded:** the source code, `public/index.html`, the tests, the
README, and `render.yaml`. Your `.gitignore` automatically excludes the
database file and `.env`, so no data or secrets are published.

### 2.3 Confirm it worked

Refresh your GitHub repository page. You should see `src`, `public`, `tests`,
`package.json`, and `render.yaml`. If the page is empty, the push failed —
scroll up in PowerShell and read the error.

---

## Part 3 — Deploy on Render

### 3.1 Create the service

1. Go to **https://render.com** and click **Get Started**
2. Sign up with **GitHub** (this also grants access to your repositories)
3. On the dashboard, click **New +** → **Blueprint**
4. Find `unidrive-backend` in the list and click **Connect**
5. Render reads `render.yaml` and shows a summary of what it will create —
   click **Apply**

Render now builds and starts the app. This takes about a minute. There is
nothing to install because the project has no dependencies.

### 3.2 Wait for "Live"

Watch the status in the dashboard. It goes through **Build** → **Deploy** →
**Live**. If it says **Failed**, open the **Logs** tab — the error message will
tell you what happened (see Troubleshooting below).

### 3.3 Your permanent link

At the top of the service page Render shows something like:

```
https://unidrive.onrender.com
```

**That is your permanent URL.** Bookmark it. It does not depend on your laptop,
your Wi-Fi, or any PowerShell window being open.

---

## Part 4 — Verify the deployment

Open two URLs in your browser.

**Health check** — this proves the server is running:

```
https://unidrive.onrender.com/api/health
```

Expected response:

```json
{"status":"ok","service":"UniDrive API","version":"1.0.0","time":"..."}
```

**The app itself:**

```
https://unidrive.onrender.com
```

You should see the UniDrive login screen. Log in with:

| Email | Password |
| --- | --- |
| `f240693@cfd.nu.edu.pk` | `Password123!` |
| `ayesha@cfd.nu.edu.pk` | `Password123!` |
| `admin@nu.edu.pk` | `Admin123!` |

If the ride list loads with real rides, the database was created and seeded
automatically on the server. Nothing else to do.

---

## Part 5 — Share it with your friends

Send them the plain URL:

```
https://unidrive.onrender.com
```

It works on any phone, any network, anywhere. No app install, no account on
their side.

### What they should do

**Quick look** — log in with one of the demo accounts above.

**Real demo (much better)** — have them tap **Sign up** and create their own
account:

- Any email ending in `.edu.pk` works, e.g. `friend1@cfd.nu.edu.pk`. It does
  not need to be a real mailbox.
- Password: at least 8 characters with a letter and a number.
- A 6-digit code is required. On this demo deployment **no email is sent** —
  the code is printed in a notice on the verification screen. Your friend types
  it in and the account is verified. (Once you configure real email below, that
  notice disappears and the code only arrives in the inbox.)

Then have them post a ride. Refresh your own phone and their ride appears in
your list. Book it, have them accept it, and both of you see the status change
with contact details unlocked. Two devices, two accounts, one shared database.

---

## Part 6 — Updating the live site later

After the first deployment, updating is one command. Edit your files, then:

```
cd D:\Downloads\unidrive-backend
git add .
git commit -m "Describe what changed"
git push
```

Render notices the new commit and redeploys automatically in about a minute.
No need to touch the Render dashboard.

---

## Good to know about the free tier

**It sleeps after ~15 minutes of inactivity.** The next visitor waits roughly
50 seconds while it wakes, then everything is normal speed. Before a demo,
open the link a minute early so it's already awake.

**Data resets on redeploy.** Free instances have no persistent disk. The demo
data is re-seeded automatically on every boot, so the app always looks
populated — but accounts your friends create are lost when you redeploy. That's
usually fine for a course project. To keep data permanently, upgrade the
instance and attach a disk mounted at `/opt/render/project/src/data`, keeping
`DATABASE_PATH=./data/unidrive.db`.

**Rate limits.** `render.yaml` sets `TRUST_PROXY=true`, so each visitor is
limited individually (240 requests/minute, 20/minute on login). A group demo
won't hit this.

---

## Settings you may want to change

All of these are environment variables. In Render, open your service →
**Environment** → edit a variable → **Save Changes** (the app restarts).

| Variable | Default | When to change it |
| --- | --- | --- |
| `ADMIN_PASSWORD` | `Admin123!` | **Change this** if you share the link widely |
| `EXPOSE_VERIFICATION_CODE` | `true` | Set `false` once you configure real email |
| `SEED_ON_START` | `true` | Set `false` if you want a clean database with no demo accounts |
| `ALLOWED_EMAIL_DOMAINS` | `edu.pk` | Add more suffixes, comma-separated |
| `MAIL_TRANSPORT` | `console` | Set `smtp` to send real verification emails |

The code is only ever returned to the browser when no real email was sent, so
turning on SMTP turns it off in the API and the UI in one step, even if
`EXPOSE_VERIFICATION_CODE` is still `true`.

### Enabling real email (optional)

By default the verification code is shown on screen instead of being emailed,
which is why signup works with no mail server. The API is explicit about this:
every response carries `emailDelivered: false` and `mailTransport: "console"`,
and the UI responds by showing the code in a notice. Turn on real email and
that notice disappears automatically — no frontend change needed.

**First, install the mailbox service.** Create a free account with a provider
that offers SMTP. Brevo gives 300 messages/day free and is the easiest to set
up; Mailgun and SendGrid also work.

**Second, get the SMTP credentials** from the provider's dashboard
(Brevo: *SMTP & API → SMTP*). They look like:

| Provider | Host | Port | Secure |
| --- | --- | --- | --- |
| Brevo | `smtp-relay.brevo.com` | `587` | `false` (STARTTLS) |
| Mailgun | `smtp.mailgun.org` | `587` | `false` (STARTTLS) |
| Gmail (app password) | `smtp.gmail.com` | `465` | `true` |

**Third, add the variables in Render** → your service → **Environment**:

```
MAIL_TRANSPORT=smtp
SMTP_HOST=smtp-relay.brevo.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-smtp-username
SMTP_PASS=your-smtp-password
MAIL_FROM=UniDrive <no-reply@yourdomain.com>
EXPOSE_VERIFICATION_CODE=false
```

Save. The app restarts and signup now emails the code. The "no email was sent"
notice is gone, and the code exists only in the inbox.

Two things that trip people up:

- **`MAIL_FROM` must be an address the provider allows you to send from.** With
  a new Brevo account you can only send from your verified sender address, and
  Brevo's SMTP username is not necessarily your login email.
- **Set `EXPOSE_VERIFICATION_CODE=false` at the same time.** If you leave it on,
  the app is sending real mail *and* printing the code on screen, which defeats
  the point of verification.

Check the Render **Logs** tab after a signup. With `MAIL_TRANSPORT=smtp` a
failed send is logged as `verification email could not be sent` with the SMTP
reply, and the account is still created, so the code can be resent.

To test it before deploying, run locally with the same variables:

```
MAIL_TRANSPORT=smtp SMTP_HOST=smtp-relay.brevo.com SMTP_PORT=587 SMTP_SECURE=false `
  SMTP_USER=your-username SMTP_PASS=your-password MAIL_FROM="UniDrive <no-reply@yourdomain.com>" `
  EXPOSE_VERIFICATION_CODE=false npm start
```

---

## Alternative hosts

### Railway

Similar flow, slightly different screens.

1. Push to GitHub as in Part 2.
2. Go to **https://railway.app** → **New Project** → **Deploy from GitHub repo**
   → choose `unidrive-backend`.
3. Railway detects Node automatically. Open **Variables** and add:
   ```
   NODE_ENV=production
   COOKIE_SECURE=true
   TRUST_PROXY=true
   SEED_ON_START=true
   EXPOSE_VERIFICATION_CODE=true
   DATABASE_PATH=./data/unidrive.db
   ```
4. **Settings → Networking → Generate Domain** to get your public URL.

Railway doesn't sleep, but its free trial is time-limited; after that it's
about $5/month.

### A VPS (most durable, ~$4/month)

For a link that stays online all semester with persistent data, use a small
server from Hetzner, DigitalOcean, or Contabo:

```bash
# on the server, as root
apt update && apt install -y curl git
curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
apt install -y nodejs
git clone https://github.com/YOUR-USERNAME/unidrive-backend.git /opt/unidrive
cd /opt/unidrive
npm install -g pm2
NODE_ENV=production COOKIE_SECURE=true TRUST_PROXY=true SEED_ON_START=true \
  pm2 start src/server.js --name unidrive
pm2 save && pm2 startup
```

Then put Caddy in front for automatic HTTPS:

```bash
apt install -y caddy
```

In `/etc/caddy/Caddyfile`:

```
yourdomain.com {
    reverse_proxy localhost:4000
}
```

Point your domain's DNS at the server's IP, run `systemctl reload caddy`, and
`https://yourdomain.com` is live with a valid certificate. Set
`COOKIE_SECURE=true` — it already is in the command above.

---

## Troubleshooting

**Render says "Failed" during build.** Open the **Logs** tab. The most common
cause is `NODE_VERSION` being unsupported — `render.yaml` pins `24`, which
Render supports. If you changed it, set it back.

**The site loads but login fails.** Open the browser's developer tools
(F12) → **Network** tab → try logging in → look at the failing request. If it
returns 403, cookies aren't being accepted; confirm `COOKIE_SECURE=true` and
that you're on `https://`, not `http://`.

**"Please verify your university email" on login.** The account was created but
verification wasn't completed. Use the code shown on the signup screen, or tap
"Resend code".

**Signup says "Only university addresses ending in .edu.pk are accepted".** The
email must end in `.edu.pk`. Any prefix works — `anything@cfd.nu.edu.pk`.

**The page is blank or stuck loading.** The free instance may be waking up.
Wait 60 seconds and refresh.

**`git push` asks for a password and rejects it.** GitHub no longer accepts
account passwords. Use the browser sign-in it offers, or create a Personal
Access Token at https://github.com/settings/tokens and paste that as the
password.

**I changed something but the site didn't update.** Check that the push
succeeded (`git log -1`), then look at Render's **Events** tab for a new deploy.

**I want to start over with a clean database.** Set `SEED_ON_START=false`,
save, then set it back to `true` and save again — two restarts wipe and reseed.
