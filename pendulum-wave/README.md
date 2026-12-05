# Pendulum Wave

The page remembers in pictures.

Sixteen pendulums on one shared beat, each a different length, so the array
slowly un-stages itself into a wave. Every beat the middle bob — the one with
the warm halo — drops one pixel of ink into a remembered word. A full beat
later the picture is finished in the light. Then the page lets it go: the ink
grains detach, sink, and pile up on the floor. Memory drawn, then released to
gravity.

- **spell** (`space`) — draw the next remembered word.
- **auto** (`a`) — the wave chooses the words itself, one after another.
- **forget** (`f`) — every picture goes; the floor is wiped.
- **tempo** — how many seconds one swing of the slowest pendulum takes.
- **drift** — how quickly the pendulums lose their shared beat.
- **fade** — how long a finished picture stays lit before it is released.
- **click the stage** — a gust: grains scatter, the piles shake.

The pendulum ladder is the classic one — frequency ratios 17 through 32 — so
the wave pattern is real physics dressed as typography. The pictures are
rasterized from the word itself, in the tab, at draw time; the queue is a
shuffled deck of words this piece is allowed to remember.

```bash
python3 -m http.server 8765
```

Then open <http://localhost:8765>. One file of JavaScript, one of CSS, no
dependencies, no network, no build step.