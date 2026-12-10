# Contributing to Mosaic

Thanks for wanting to help! Bug reports, ideas, translations, documentation fixes and code are all welcome.

## Reporting a bug

1. Check the [open issues](../../issues) first.
2. Open a [bug report](../../issues/new/choose). Say what you did, what you expected and what happened instead.
3. If you can, paste Mosaic's diagnostic info (**Settings → Help → Copy diagnostic info**). It contains no card text
   and no personal file names, but read it before posting anyway.

Security problems: please don't open a public issue. See [SECURITY.md](SECURITY.md).

## Suggesting a feature

Open a [feature request](../../issues/new/choose) and describe the problem you want to solve, not only the solution.
Mosaic stays local-only and private, so ideas that need an account or a server won't be taken up.

## Changing the code

1. Fork the repository and create a branch from `main`.
2. Set up and run the app as described in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).
3. Make your change. Keep it focused: one fix or feature per pull request.
4. Add or update tests (`tests/unit/` for logic, `tests/e2e/` for behaviour in the app).
5. Run `npm run check`. It must pass.
6. Open a pull request and fill in the template. Screenshots help for anything visible.

### Things every change must keep

- **Local only:** no accounts, cloud, telemetry or auto-update.
- **Never destroy user files:** deleting goes to the Recycle Bin / trash only, and saves are atomic.
- **Security:** `contextIsolation` on, `nodeIntegration` off, every IPC input validated.
- **Dependencies:** MIT, Apache 2.0 or BSD licences only.
- **No personal paths, names or drives** in code, tests or screenshots.

The full list, with the reasons, is in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md#rules-the-code-keeps).

### Style

- TypeScript everywhere, checked by `tsc` and ESLint (`npm run lint`).
- Text in the app is plain, friendly English: short sentences, no jargon. The Android app also has German
  (`src/shared/i18n/`); new phone-visible text needs a German version too.
- Commit messages: a short summary line, then a blank line and what changed and why.

## Licence

By contributing you agree that your contribution is released under the project's [MIT Licence](LICENSE).
