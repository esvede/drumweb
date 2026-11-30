// Tape-saturatie als AudioWorklet: zachte tanh-verzadiging met een hoog-afval
// dat met de drive meezakt (band wordt doffer naarmate hij harder wordt aangestuurd).
// Parameter drive: 0 (schoon) tot 1 (vol).
class Tape extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'drive', defaultValue: 0.25, minValue: 0, maxValue: 1, automationRate: 'k-rate' }];
  }

  constructor() {
    super();
    this.lp = [0, 0];
  }

  process(inputs, outputs, params) {
    const inp = inputs[0];
    const out = outputs[0];
    if (!inp || inp.length === 0) return true;
    const drive = params.drive[0];
    const g = 1 + drive * 7;
    const makeup = 0.5 / Math.tanh(g * 0.5);
    const fc = 18000 - drive * 11000;
    const a = 1 - Math.exp((-2 * Math.PI * fc) / sampleRate);
    for (let ch = 0; ch < out.length; ch++) {
      const x = inp[Math.min(ch, inp.length - 1)];
      const y = out[ch];
      let lp = this.lp[ch] || 0;
      for (let i = 0; i < y.length; i++) {
        const s = Math.tanh(x[i] * g) * makeup;
        lp += a * (s - lp);
        y[i] = lp;
      }
      this.lp[ch] = lp;
    }
    return true;
  }
}

registerProcessor('tape', Tape);
