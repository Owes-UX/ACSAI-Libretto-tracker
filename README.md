# ACSAI Grade Tracker

A single-page web app for Sapienza ACSAI students to track exam grades, their
weighted average, and a projected graduation grade. Unofficial, not affiliated
with Sapienza University of Rome.

Built as one static site with no build step. Sign-in and cloud sync use
Supabase. The page also keeps a copy in the browser so it opens offline.

## Repository layout

    site/                     Everything that gets deployed
      index.html              Page shell, fonts, styles
      app.js                  The whole app (vanilla JavaScript, no framework)
      sw.js                   Service worker: keeps the app openable offline
      404.html                Shown for addresses that do not exist
      maintenance.html        Shown while the site is down for maintenance
      _headers                Security headers (CSP, HSTS, and more)
      fonts/                  Self-hosted Schibsted Grotesk
      vendor/                 Self-hosted supabase-js
    maintenance-switch/       The _redirects file that turns on maintenance mode
    supabase-setup.sql        Database security: run once in Supabase
    netlify.toml              Tells Netlify to publish the site/ folder

## Configure before deploying

Open `site/app.js` and fill in the three constants near the top:

    const OWNER_NAME     = "";   your name, shown in the privacy policy and terms
    const CONTACT_EMAIL  = "";   an address people can write to about their data
    const HOSTING_REGION = "";   your Supabase project region, e.g. "EU (Frankfurt)"

These appear in the privacy policy. Until they are set, both legal pages show
them as missing, in red.

The Supabase URL and the public anon key are also in `app.js`. The anon key is
meant to be public: what protects each student's data is Row Level Security in
the database, not the key. Never put the Supabase service_role key in this
project.

## Deploy with Netlify (from this repository)

1. In Netlify, choose Add new site, then Import an existing project, and pick
   this GitHub repository.
2. Netlify reads `netlify.toml`, so the publish directory is already set to
   `site`. Leave the build command empty.
3. Deploy. Every push to the main branch publishes automatically.

In Supabase, under Authentication then URL Configuration, set the Site URL and
add it under Redirect URLs, so confirmation and password-reset emails open the
app.

## Database setup

Run `supabase-setup.sql` once in the Supabase SQL Editor. It turns on Row Level
Security so each signed-in student can read and change only their own grades,
removes duplicate rows, and restricts sign-up to @studenti.uniroma1.it emails.
After running it, enable the Before User Created hook as described in the file.

## Email

Supabase's built-in email sender only delivers to your own team and is rate
limited, so password-reset and confirmation emails to other students will not
arrive. Connect a custom SMTP sender (Authentication, then Emails) before other
people sign up.

## Maintenance mode

To take the app offline for maintenance, copy
`maintenance-switch/_redirects` into the `site/` folder and push. Every request
to the app then shows `maintenance.html`. To bring it back, delete
`site/_redirects` and push again. Files such as `app.js` keep loading, and
unknown addresses still show `404.html`.

## Security

- Data is encrypted in transit (TLS) and at rest (AES-256) by Supabase.
- Row Level Security keeps each student's grades private to their account.
- A Content Security Policy and other headers are set in `site/_headers`.
- No analytics, no tracking, no third-party requests except Supabase.
