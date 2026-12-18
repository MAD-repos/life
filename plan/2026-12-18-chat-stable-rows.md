# A chat row's height is final on first render (18 Dec 2026)

## Goal

Scrolling up a chat page on the phone never jumps. #3520 fixed the page's anchor and paging; the owner still sees jumps
on his iPhone while scrolling up. The remaining cause is rows that change height after they first draw: SwiftUI's lazy
stack lays a row out when it comes into view, and anything that later grows or shrinks it moves the page. Every preview
stays (photos, videos, GIFs, link pictures, stickers, files), and each stays openable.

## What changes a row's height after it draws (audit of `apps/ios/Life/Messaging`, `LifeUI`)

| Row part | Today | Fix |
|---|---|---|
| Photo/video tile, size unknown | 0.75-thumb square spinner, then the image's own fit | One tile size from the data (`ChatTile`); unknown size: a full-thumb square; the image fits inside it |
| Photo/video thumb failed | `MediaFailed`: 0.75 wide, min 0.5 high | The failure fills the same tile |
| GIF | 0.75 square spinner, then an unsized `Color.clear`, then the player at its aspect | The same tile through loading, playing and failure |
| Link preview picture | Card grows by up to 0.6 thumb when its picture decodes | Room reserved at a fixed height whenever the link has a picture |
| Translation | "Translating…" (one line) replaced by the translation; redone each time the row comes back | Translations kept in memory for the run; while translating, the placeholder takes the original's height |
| Row frame for the long press | `@State` written on every scroll frame: each visible row redraws per frame (stutter) | Kept in a plain reference, read only on the long press |

Stable already: stickers (fixed box), voice notes (transcript arrives with the message), faces, ticks, reactions.

## Never again

- `ChatTile` (Kit, pure) is the one place a chat picture's size is decided; tested in Kit.
- Rule in `apps/ios/AGENTS.md`: a chat row draws at its final height from its data; anything loaded later draws into
  room already reserved.

## Proof

- Kit tests for `ChatTile`.
- Live data on a simulator paired to the owner's Life: the same long chat, recorded scrolling up; no row changes height
  as it loads (frames compared), then on his iPhone after the over-the-air build.
