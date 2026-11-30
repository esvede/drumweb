# Drumweb

A free, open source drum pad and step sequencer that runs in your browser. Sixteen pads, eight patterns, a pitch for every
step, your own samples on any pad, MIDI and wav export. Made to jam and practise on: simple, quick, nothing to install.

> 🚧 **Work in progress.** This repository follows the build as it happens; there is no release yet.

![Drumweb](docs/drumweb.png)

## 🥁 What it does

- **16 pads** with velocity: the middle of a pad hits hard, the edge soft. Or play them from your keyboard or a MIDI pad.
- **A 16-step sequencer** per pad, with **eight patterns** (A to H), tempo, swing, tape and reverb.
- **Pitch mode**: the 16 pads play one sound on 16 pitches, so you can play a bass line or a melody on the pads.
- **A pitch per step**: give every step in the sequencer its own note.
- **Your own samples**: drop a wav, mp3, ogg or flac on a pad. It is read in your browser and kept there; nothing is
  uploaded.
- **MIDI learn**: map the knobs to your hardware.
- **Export** a pattern as a seamless wav loop, or all patterns as json.
- **English or Dutch**: the interface is in English, with an EN/NL switch in the header (your choice is remembered).
- Everything you make is **saved in your browser** as you go.

## 🚀 Try it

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

`space` plays or stops, `enter` turns recording on or off, `T` toggles pitch mode, `backspace` clears a track.

## 🛠️ For developers

No build step and no dependencies: plain JavaScript modules and the Web Audio API.

```bash
node varianten/a/test/toets.mjs      # clock, patterns, pitch, MIDI learn, wav, synth kit
node varianten/a/test/browser.mjs    # headless Chrome with real audio (needs Chrome installed)
```

## 💛 Licence

Open source under the [MIT License](LICENSE). Use it, change it, build on it. Made by [sjoeff](https://sjoeff.com).
