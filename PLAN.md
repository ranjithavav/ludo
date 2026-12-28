# Ludo Royale: build plan

**Developer:** Ranjith A V

Friends open a link, enter a room code, and play Ludo together with 2, 4 or 6 players, on phones or computers. They can send Malayalam voice messages and emoji. No install, no sign-up and **no database**.

## Interface

| 2 players | 6 players | Early idea for the chat |
|---|---|---|
| ![2 players on a phone](docs/mockups/phone2.png) | ![6 players on a phone](docs/mockups/phone6.png) | ![Chat on a phone](docs/mockups/phonechat.png) |

| Lobby on a computer | 4 players on a computer | 6 players on a computer |
|---|---|---|
| ![Lobby](docs/mockups/lobby.png) | ![4-player game](docs/mockups/game4.png) | ![6-player game](docs/mockups/game6.png) |

These are design mockups drawn in code (`docs/mockups/`), not a working game. The board drawing in `board.js` can be reused in the real game.

## How it runs without a database

- **GitHub Pages** hosts the game, at `https://<username>.github.io/<repo>/`. On the free GitHub plan the repository must be public.
- **GitHub Actions** runs the tests and publishes each push to `main`.
- **Direct connections (WebRTC, using the PeerJS library)** carry moves and voice messages between the players' browsers.
- **PeerJS's free public service** introduces the browsers to each other when someone joins. It does not store the game, and it needs no account.
- **Encrypted relay:** when two networks refuse a direct connection, messages go through free public relays (EMQX and HiveMQ) instead. They are encrypted between the two devices and not stored in any database.

The player who creates the room is the **host**. The host's browser rolls the dice, checks every move and sends the result to everyone. Nothing is stored online: the game lives on the players' devices, and what players say is not kept anywhere.

## Rooms

A game can only be played inside a room that someone has created. There is no solo, offline or random-match play.

1. One player picks 2, 4 or 6 players and creates the room. They get a code and a link to share.
2. Others join with that code or link and wait in the waiting room, which shows who has joined.
3. The game starts by itself when every seat is filled. The creator can also start it with one seat empty: with 3 players in a 4-player room, or 5 in a 6-player room. That seat stays empty and is skipped.
4. The game stays until its creator presses "Stop and exit". Nothing else ends or resets it.

- A code that doesn't match an open room shows "Room not found. Check the code, or create a room."
- A full room, or one whose game has started, takes no new players. Someone who dropped out can still return to their own seat.
- Every player, the creator included, can press "Exit room". The game goes on for the others, and they can come back. Minimising the game does not pause it: the turns of a minimised or disconnected player are played for them until they are back. A minimised player first gets 10 seconds to return. It pauses only when everyone else has pressed "Exit room".
- Each device keeps the games it was in, and the lobby offers to continue them. If everyone was away, play goes on from the newest copy.

## Developer credit

"Developed by Ranjith A V" appears at the bottom of the lobby on phones and computers, and in the README.

## Voice messages and emoji

- 21 recorded Malayalam voice clips, sorted by moment: cutting a piece, being cut, no 6, someone too slow, and winning. One tap plays the clip for everyone and shows its words beside the player.
- Clips play one at a time, so players never talk over each other. The sound button turns them off, and each player can mute another.
- An emoji row for quick reactions, and more in the panel.
- There is no typing. Phones accept only these clips and emoji, so nobody can send anything else.
- What was said shows for a few seconds and is then gone. No history is kept, on screen or on any device.
- The clips are in `src/assets/voice`, and their words in `src/chat/phrases.ts`.
- They appear only once the game has started.

## Mobile

- Portrait layout first, from 360 px wide, with larger layouts for tablets and computers.
- Tokens have a touch area bigger than their picture. If only one move is possible, it plays by itself.
- The layout adjusts when the keyboard opens, so the name and code boxes are never hidden.
- Sounds for the dice, for each step of a token, for a caught token and for an emoji from another player. A button at the top turns them off, and the device remembers it. They are made by the browser; only the voice clips are files.
- The page cannot be zoomed, so a stray pinch or double tap does not push the board off the screen.
- The screen stays awake during a game where the browser allows it.
- Tested on Chrome for Android and Safari on iPhone.

## Game rules

- Each player has 4 tokens. A 6 brings a token out.
- A 6, a capture, or getting a token home gives another roll. Three 6s in a row ends the turn.
- Landing on an opponent sends that token back to its yard, except on star squares.
- An exact roll is needed to finish. Play continues until all places are decided.
- 2 players sit opposite each other on the classic board (52 squares). 4 players use the same board. 6 players use a six-arm board (78 squares, still 13 per player).
- Each player has their own dice beside their name. It is seen from above, so only the number rolled shows.
- A turn lasts 30 seconds, then the game moves for that player. A player who is not connected is waited for only 6 seconds, and can return with the same link or code.

## Technology

TypeScript and Vite, with SVG for the board and CSS for animation.

```
src/
  game/      rules, board paths, turn logic (no screen or network code)
  net/       host, guests, rooms, reconnect, host handover
  chat/      the voice clips' words, emoji
  ui/        lobby, waiting room, board, dice, player cards, results
tests/       rules, connection and chat tests
.github/workflows/deploy.yml
```

## Steps

**Progress:** steps 1 to 4 are done and the game is published at https://ranjithavav.github.io/ludo/. Step 5 still needs a game between two real phones on different networks.

1. **Rules engine.** All rules for 2, 4 and 6 players, with tests. *Done when* thousands of simulated games finish without an illegal state.
2. **Game screen.** Board, tokens and dice matching the mockups, on phone and computer. *Done when* a full game of each size can be played on a private test page, which is not included in the published game.
3. **Online rooms.** Create, join by code or link, waiting room, live moves, reconnect, turn timer, host handover. *Done when* six browser windows finish a game, including one refresh and the host leaving, and nobody can reach the board without a valid room.
4. **Voice messages.** Malayalam clips and emoji. *Done when* they play and show correctly on Android, iPhone and computer.
5. **Publish.** Repository, automatic tests and GitHub Pages. *Done when* an Android phone and an iPhone on different networks finish a game at the public link.
6. **Polish.** Dice tumble, token hops, capture and win effects, sounds with mute, reduced-motion support, symbols on tokens for colour-blind players.

## Known limits of having no database

- **The host matters.** If the host minimises or exits, another player's device takes over within seconds. If the host's device vanishes without warning, it can take up to a minute or so. Every device keeps a copy of the game for this.
- **If everyone leaves,** the game waits as a saved copy on the players' devices. It is lost only if every player clears their browser data. A player who was away when the creator stopped the game may still see it in their lobby.
- **The free services have no guarantee.** If PeerJS's service is down, rooms are created and joined through the relays instead. If both relays are down, players on strict networks cannot join. A paid relay could replace them later.
- **Security.** Each device proves who it is by signing a fresh question, so nobody can copy a player's identity. Everything that arrives, from guests and from the host, is checked before use. The public services never see the room code. The published page may run only its own code.
- **Fair play without a server.** The host's device runs the game, but every connected phone adds a secret number to each roll and checks each move against the rules. It warns its player if something doesn't fit. It cannot check what happened while it was disconnected, stop players who secretly work together, or stop a host from leaving or refreshing to get another roll.
- **Cheating:** guests cannot fake dice, but a skilled host could. This is fine among friends.

## What you need to provide

- A GitHub account and a repository name, at step 5.
