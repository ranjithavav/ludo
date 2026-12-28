# Ludo Royale

Online Ludo for 2, 4 or 6 friends, on phones and computers, with Malayalam voice messages and emoji. One player creates a room and the others join with its code.

**Play:** https://ranjithavav.github.io/ludo/

In Chrome or Edge, press **Install app** in the lobby to keep it as an app. The full plan is in [PLAN.md](PLAN.md).

![Ludo Royale lobby](public/icons/screen-computer.png)

## For developers

- `npm install`, then `npm run dev` opens the test page, where one device plays every side. The real game is at `/` on the same address.
- `npm test` checks the rules and rooms. `npm run test:ui` plays full games in Microsoft Edge, and `npm run test:online` plays one online with six browser windows (`test:relay` does it with direct connections blocked).
- `npm run build` makes the published site, which leaves out the test page.
- Every push to `main` is tested and published by GitHub Actions.

Developed by **Ranjith A V**
