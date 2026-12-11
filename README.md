<p align="center">
  <img src="./assets/prod/t3-black-web-icon-192x192.png" width="80" height="80" alt="XA icon" />
</p>

<h1 align="center">XA Desktop</h1>

<p align="center">XA Security's desktop app for working with coding agents. Installed, it is called <strong>XA Code</strong>.</p>

> **Unofficial fork.** XA Desktop is an unofficial fork based on the [T3 Code](https://github.com/pingdotgg/t3code) source code. It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc.

## What it is

XA Code runs the coding agents already installed on your machine (Claude Code, Codex and others) behind one interface: projects, threads, terminals, diffs and previews in a single window. It uses your own agent subscriptions; XA does not proxy or bill for them.

It is the upstream desktop app with three changes:

- **Digital XA sign-in is required.** Nothing in the app works until an active XA employee signs in.
- **XA branding.** The name, icons and logo are XA's.
- **No upstream reporting.** Product analytics are off unless XA configures its own endpoint, and update links point at this repository.

## Signing in

Sign in with the mobile number on your XA employee profile. Digital XA texts you a code, the same way the XA mobile app does.

| Situation                                                              | What the app does                                                                                       |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| You are an active employee                                             | Opens, and remembers you on this computer                                                               |
| Your status is anything else (onboarding, suspended, terminated…)      | Stays on the sign-in screen                                                                             |
| Your status changes, or your session is revoked, while the app is open | Locks within five minutes and stops its local server and any running agents                             |
| Digital XA can't be reached                                            | Keeps working for up to four hours after the last successful check, then locks until it can check again |

**Sign Out of Digital XA** is in the app menu. The session is stored encrypted with the operating system's keychain, in the app's own folder (`~/.xacode`).

Only people with an employee record and a mobile number can sign in; dashboard-only accounts cannot.

## Running from source

You need Node 26 and pnpm. See the [development runbook](./docs/operations/00_development.md#first-checkout) for the full setup.

```sh
pnpm install
cp .env.example .env   # then fill in the XA values below
pnpm dev:desktop
```

### Build settings

Sign-in is configured when the app is built. Put these in `.env` (git-ignored) or the build environment:

| Setting                | Required            | What it is                                                                                                                           |
| ---------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `XA_SUPABASE_URL`      | Yes                 | Digital XA's Supabase project URL                                                                                                    |
| `XA_SUPABASE_ANON_KEY` | Yes                 | That project's public anon key. Never the service-role key: this value ships inside the app                                          |
| `XA_PORTAL_SECRET`     | Yes, for production | The pass Digital XA's firewall expects from XA's own apps. Without it every request is challenged and sign-in can't reach the server |
| `XA_AUTH_BASE_URL`     | No                  | Digital XA's address. Defaults to `https://digital.xasecurity.ca`                                                                    |

A build without the two Supabase values cannot be unlocked.

### Building an installer

```sh
pnpm dist:desktop:dmg     # macOS
pnpm dist:desktop:win     # Windows
pnpm dist:desktop:linux   # Linux AppImage
```

Installers are not signed or notarised unless you supply signing credentials; see the [release runbook](./docs/operations/03_release.md).

## Where XA's changes live

| Change                                                   | Location                                            |
| -------------------------------------------------------- | --------------------------------------------------- |
| Sign-in service: session, status checks, lockout         | `apps/desktop/src/app/DesktopXaAuth.ts`             |
| Sign-in screen and the gate that holds the app behind it | `apps/web/src/xaAuth/`                              |
| Build settings                                           | `apps/desktop/vite.config.ts`, `.env.example`       |
| Icons and logo                                           | `assets/`, `apps/web/src/components/XaWordmark.tsx` |

The app talks to three Digital XA endpoints: `/api/portal/auth/send-code`, `/api/portal/auth/verify-code` and `/api/portal/me`.

## Not yet XA's

These still behave as they do upstream:

- The `t3code://` link scheme and the `t3` command, so the app can clash with a T3 Code install on the same machine.
- Documentation, privacy and terms links, which go to t3.codes.
- In-app feedback and issue triage, which report to the T3 Code team.
- The server build downloaded onto remote SSH hosts.
- The mobile and marketing apps, which this fork does not use.
- Sign-in runs only in the desktop app. Serving the web app with `t3 serve` is not gated.

## Staying current with upstream

`main` mirrors `pingdotgg/t3code`. The `xa-white-label` branch carries XA's changes on top of it.

Merging upstream brings back text that names T3 Code. After each merge, rename it and regenerate the translation catalogs (`vp run i18n:generate` in each app), then run `vp run check:changed`.

## License

The source code in this repository is licensed under the [MIT License](./LICENSE).

## Upstream trademarks

The MIT license applies **only to the source code**. It does not grant any rights to T3 Tools, Inc.'s trademarks, branding, or trade dress, including the **T3 Code** name, wordmark, logos, and application icons.

If you fork, redistribute, or build on T3 Code's source code:

- **Use your own branding.** Replace the T3 Code name, wordmark, logos, and application icons in any public fork, redistributed build, website, package, or app store listing.
- **Be explicitly clear that your project is unofficial.** Do not use the T3 Code name, wordmark, logo, or branding in your own projects without making it unmistakably clear that your project is unofficial and not affiliated with or endorsed by T3 Tools, Inc.

Using our name, wordmark, logo, or branding in a way that suggests official status or affiliation is trademark infringement and unlawful. **Any project indicating or implying that it is an official version of T3 Code when it is not will be pursued to the full extent of the law.**

See [TRADEMARK.md](./TRADEMARK.md) for the full trademark and branding policy.
