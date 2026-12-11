<p align="center">
  <img src="./assets/prod/t3-black-web-icon-192x192.png" width="80" height="80" alt="XA Code icon" />
</p>

<h1 align="center">XA Code</h1>

<p align="center">XA Security's internal desktop app for running coding agents.</p>

> **Unofficial fork.** XA Code is an unofficial fork based on the [T3 Code](https://github.com/pingdotgg/t3code) source code. It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc.

XA Code runs the coding agents installed on your machine (Claude Code, Codex and others) behind one interface. It is the upstream desktop app with three changes:

- **Digital XA sign-in is required.** The app stays on a sign-in screen until an active XA employee signs in with the SMS code they use for Digital XA. Their status is checked again every five minutes while the app is open, and the app locks when it changes.
- **XA branding.** Name, icons and logo are XA's.
- **No upstream reporting.** Product analytics are off unless XA configures its own endpoint, and release links point at this repository.

## Building

Follow the [development runbook](./docs/operations/00_development.md#first-checkout). In addition, sign-in needs two values at build time, in `.env` or the build environment (see `.env.example`):

```
XA_SUPABASE_URL=https://<project-ref>.supabase.co
XA_SUPABASE_ANON_KEY=<the project's public anon key>
```

A build without them cannot be unlocked. `XA_AUTH_BASE_URL` overrides the Digital XA origin, which defaults to `https://digital.xasecurity.ca`.

## Staying current with upstream

`main` mirrors `pingdotgg/t3code`, and the `xa-white-label` branch carries XA's changes on top of it. The sign-in gate is in `apps/desktop/src/app/DesktopXaAuth.ts` and `apps/web/src/xaAuth/`. Merging upstream brings back strings that name T3 Code, so rename them and regenerate the translation catalogs (`vp run i18n:generate` in each app) after each merge.

## License

The source code in this repository is licensed under the [MIT License](./LICENSE).

## Upstream trademarks

The MIT license applies **only to the source code**. It does not grant any rights to T3 Tools, Inc.'s trademarks, branding, or trade dress, including the **T3 Code** name, wordmark, logos, and application icons.

If you fork, redistribute, or build on T3 Code's source code:

- **Use your own branding.** Replace the T3 Code name, wordmark, logos, and application icons in any public fork, redistributed build, website, package, or app store listing.
- **Be explicitly clear that your project is unofficial.** Do not use the T3 Code name, wordmark, logo, or branding in your own projects without making it unmistakably clear that your project is unofficial and not affiliated with or endorsed by T3 Tools, Inc.

Using our name, wordmark, logo, or branding in a way that suggests official status or affiliation is trademark infringement and unlawful. **Any project indicating or implying that it is an official version of T3 Code when it is not will be pursued to the full extent of the law.**

See [TRADEMARK.md](./TRADEMARK.md) for the full trademark and branding policy.
