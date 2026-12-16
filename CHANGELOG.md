# Changelog

## 2.0.0

### Changed

- Moved to Termix plugin API 2: the backend runs in its own process and the tab in a sandboxed frame. Needs Termix 26.11.2 or newer; older Termix servers keep 1.2.3

## 1.2.3

### Fixed

- Dashlane's Cloudflare answered every request from the plugin with "Attention Required!", because it blocks Node's built-in fetch, which Termix's `ctx.fetch` uses. Requests to `api.dashlane.com` now go through Node's `https` module, like the Dashlane CLI's do. The plugin asks for the `network:sockets` capability for this and only ever reaches `api.dashlane.com` with it
- After Dashlane's firewall (Cloudflare) blocked a request, every host connection and every host metrics sample asked Dashlane again, a few times a minute, which kept the block in place. The plugin now stops asking Dashlane for 5 minutes after a block, doubling up to an hour while blocks go on, and the error says until when. A request that reaches Dashlane ends the wait

## 1.2.2

### Fixed

- Connecting or syncing failed with "Dashlane answered 403 with a body that is not JSON". Requests now carry the Dashlane CLI's client headers (`dashlane-client-agent` and its user agent), which Dashlane's gateway expects from requests signed with a CLI device key
- When something other than Dashlane's API answers, such as Dashlane's firewall or a proxy in your network, the error now says who answered and what the page says, instead of only "not JSON"

## 1.2.1

### Fixed

- The plugin stopped on start with "cannot register secret scheme "dashlane": it is not listed in contributes.auth.secretSchemes". The manifest now declares the `dashlane` scheme

## 1.2.0

### Added

- Keep passwords in Dashlane: credentials get a `dashlane://<id>/password` reference instead of the password, and the password is read from Dashlane each time a host connects, like the Secret Sources plugin does for 1Password. No password is stored in Termix. On by default, also for accounts connected before, so their next sync swaps the stored passwords for references. Turn it off per user in the tab. The plugin now asks for the `auth:provide` capability to resolve the references

## 1.1.0

### Added

- Every imported credential is tagged `dashlane:<id>` with its Dashlane id, which stays the same across syncs and when a credential is made again. The tab shows it under each credential. Credentials imported before get the tag on the next sync

## 1.0.0

### Added

- Connect a Dashlane account with a service device key from `dcli devices register`
- Pick which Dashlane collections to import
- Logins in those collections become Termix password credentials, in a folder per collection and tagged `dashlane`
- Sync on a schedule an admin sets, or with Sync now
- Changed logins are updated, and logins that leave the collections can be deleted from Termix
