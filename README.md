# Drumweb

A free, open source drum pad and step sequencer that runs in your browser. Sixteen pads, eight patterns that you can chain,
a pitch for every step, your own samples on any pad, MIDI and wav export. Made to jam and practise on, not to build whole songs:
simple, quick, nothing to install.

**Try it now:** open **[esvede.github.io/drumweb](https://esvede.github.io/drumweb/)**, click the device once to turn the
sound on, and play. Nothing to install, nothing is uploaded. Latest version: see
[Releases](https://github.com/esvede/drumweb/releases/latest).

![Drumweb](docs/drumweb.png)

## 🥁 What it does

- **16 pads** with velocity: the middle of a pad hits hard, the edge soft. Or play them from your keyboard or a MIDI pad.
- **A 16-step sequencer** per pad, with **eight patterns** (A to H), tempo, swing, tape and reverb.
- **Pitch mode**: the 16 pads play one sound on 16 pitches, so you can play a bass line or a melody on the pads.
- **A pitch per step**: give every step in the sequencer its own note.
- **Your own samples**: drop a wav, mp3, ogg or flac on a pad. It is read in your browser and kept there; nothing is
  uploaded.
- **Cut and shape every sound**: per pad a start point, attack, decay and release next to volume, pitch, length and filter.
- **A short stack of blocks** on the right of the pads: every block is a pattern with a length of 8, 16 or 32 steps. The block that
  plays lights up, a tap jumps to a block (on the next bar line, so a switch never lands in the middle of a bar), copy makes a
  variation, loop repeats the stack. It is a short stack to play with, not a song timeline.
- **Mute and solo** per pad, in a thin row under the steps.
- **Record with a count in**: REC counts a bar first, and a metronome you can turn on and off.
- **Fill**: hold a key to play a variation (the hats double and the snare rolls on the last beat), let go and you are back in your loop.
- **Undo and redo** (`ctrl+z`, `ctrl+shift+z`) for steps, pads and knobs.
- **Kits you can hear first**: pick a kit in the list and every pad plays its sound for a moment before you load it.
- **Every button has a key**, shown in the button, with a short explanation on hover and a key map on `?` or `F1`.
- **Full screen** fills the screen.
- **MIDI learn**: map the knobs to your hardware.
- **Export** a pattern or the whole stack as a seamless wav loop, all patterns as json, or a zip for your DAW: the mix as wav,
  a dry wav per layer and a standard midi file with a track per pad.
- **English or Dutch**: the interface is in English, with an EN/NL switch in the header (your choice is remembered).
- Everything you make is **saved in your browser** as you go.

## 🚀 Two ways to use it

**1. In your browser, nothing to install**

Open **[esvede.github.io/drumweb](https://esvede.github.io/drumweb/)**. Chrome or Edge work best; MIDI needs a browser
with Web MIDI (Chrome, Edge).

**2. Run it on your own computer**

It needs a small local web server (browsers block a page opened straight from disk, and MIDI only works on `localhost`).

```bash
git clone https://github.com/esvede/drumweb.git
cd drumweb
python -m http.server 8788 --bind 127.0.0.1
```

Then open <http://localhost:8788/varianten/a/> and click the device once to turn the sound on. On Windows,
`varianten/a/serve.cmd` does the same with a double-click.

Out of the box it plays on sixteen built-in synth sounds. Drop your own samples on the pads to make it yours.

## ⌨️ Keys

| Keys | Pads |
| --- | --- |
| `z x c v` | 1 to 4 |
| `a s d f` | 5 to 8 |
| `q w e r` | 9 to 12 |
| `1 2 3 4` | 13 to 16 |

`5 6 7 8 9 0 - =` choose pattern A to H for the chosen block, `space` plays or stops, `enter` records (after a count in), `T` toggles
pitch mode, `G` is the fill (hold it), `/` the metronome, `backspace` clears a track, `;` and `'` mute and solo the chosen pad,
`[` and `]` choose a block, `ctrl+z` undoes, `` ` `` toggles full screen. The twelve knobs have a letter each (`Y U I O` volume, pitch,
length, filter; `H J K L` start, attack, decay, release; `B N M P` tempo, swing, tape, reverb): press it and the arrow keys turn the
knob. The arrows left and right walk along the steps, up and down set them. Press `?` or `F1` for the whole map.

## 🛠️ For developers

No build step and no dependencies: plain JavaScript modules and the Web Audio API.

```bash
node varianten/a/test/toets.mjs      # clock, patterns, stack, envelope, MIDI, zip, keys, texts (no browser)
node varianten/a/test/browser.mjs    # headless Chrome with real audio, keys, full screen, export (needs Chrome installed)
```

## 💛 Licence

Open source under the [MIT License](LICENSE). Use it, change it, build on it. Just keep the licence notice with the code.

The idea and the design are by [sjoeff](https://sjoeff.com). A mention or a link back is always appreciated.

## 🤖 Made with AI

Drumweb is made with AI as a tool: the code is written with an AI coding assistant (Claude Code). A person decides what
to build, plays it and judges every change.
