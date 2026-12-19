Mozilla-signed Firefox add-ons, one per extension version and Ellie environment:
`ellie-extension-<version>-<host>.xpi`, made by `pnpm extension:sign-firefox --app-url=<APP_URL>`
(docs/DEPLOY.md → "Firefox extension"). Committed: a signed file can't be rebuilt or changed, and
the API serves it as is to Firefox users of that environment. Without one, Firefox users get the
unsigned zip (about:debugging, until Firefox restarts).
