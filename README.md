# Finance tracker

A budget and expense tracker for a semester in Australia, made for the iPhone Home Screen. It works offline.

The app in `docs/` contains no personal figures. Everything entered in it is stored only on the phone.

- `docs/logic.js`: the budget rules
- `docs/app.js`: the screens
- `docs/sw.js`: keeps an offline copy. Raise `VERSION` with every change, otherwise phones keep the old app.
- `npm test` checks the budget rules. `npm run test:phone` runs the app in a phone-sized browser.
