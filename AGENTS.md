# Working on Dispatch

## Git

- No merge commits. Bring a branch up to date by rebasing it onto `main`, and land it on `main` as a fast-forward, so history stays one straight line.

## Testing the packaged app's links

To check that macOS hands `mailto:` or `dispatch:` links to a packaged build without a window on the user's screen:

- Package a copy with another name and bundle ID (`npx electron-packager . DispatchLinkTest --app-bundle-id=com.fynsta.dispatch.linktest --protocol=dispatch …`), never with `npm run package`, which replaces `~/Applications/Dispatch.app`.
- Put it in a folder that isn't temporary, such as the ignored `dist/`. Launch Services marks apps under `/private/tmp` as launch-disabled, and they never get links.
- In the copy's `main.js` only (`npx asar extract` its `app.asar` into `app/`, then re-sign ad hoc):
  - change `app.setName` to the copy's name, so it gets a keychain item of its own instead of asking for Dispatch's;
  - change the headless port 4517, which other sessions use;
  - make `show()` only `server.tell(event)` when headless.
- Register the copy with `lsregister -f`. Launch it with `open -g -n --env DISPATCH_HEADLESS=1 --env DISPATCH_TOKEN=… <app> --args --user-data-dir=<scratch>`. Open its UI in the browser pane and send links with `open -g '<link>'`, which keeps them in the background.
- Afterwards: quit the copy, `lsregister -u` it, delete it and its data, and `security delete-generic-password -s "<Name> Safe Storage"`.
