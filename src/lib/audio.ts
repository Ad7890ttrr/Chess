// Ultra-lightweight synthesized PICO-8 style 8-bit chiptune Web Audio SFX

class RetroAudio {
  private ctx: AudioContext | null = null;
  public enabled = true;

  private getCtx(): AudioContext | null {
    if (!this.enabled || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      this.ctx = new Ctx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private tone(
    freq: number,
    endFreq: number,
    durationSec: number,
    type: OscillatorType = 'square',
    gainLevel = 0.06,
    delaySec = 0,
  ): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + durationSec);
    }
    gain.gain.setValueAtTime(gainLevel, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.01);
  }

  move(): void {
    this.tone(420, 260, 0.055, 'square', 0.045);
  }

  capture(): void {
    this.tone(240, 95, 0.09, 'sawtooth', 0.065);
    this.tone(520, 180, 0.05, 'square', 0.04, 0.03);
  }

  check(): void {
    this.tone(660, 660, 0.07, 'square', 0.055, 0);
    this.tone(880, 880, 0.11, 'square', 0.055, 0.08);
  }

  start(): void {
    this.tone(330, 330, 0.07, 'square', 0.05, 0);
    this.tone(440, 440, 0.07, 'square', 0.05, 0.07);
    this.tone(660, 660, 0.12, 'square', 0.055, 0.14);
  }

  victory(): void {
    this.tone(523, 523, 0.09, 'square', 0.055, 0);
    this.tone(659, 659, 0.09, 'square', 0.055, 0.09);
    this.tone(784, 784, 0.09, 'square', 0.055, 0.18);
    this.tone(1046, 1046, 0.22, 'square', 0.06, 0.27);
  }

  defeat(): void {
    this.tone(392, 370, 0.12, 'sawtooth', 0.05, 0);
    this.tone(330, 310, 0.12, 'sawtooth', 0.05, 0.12);
    this.tone(262, 180, 0.24, 'sawtooth', 0.055, 0.24);
  }

  chat(): void {
    this.tone(580, 720, 0.045, 'triangle', 0.05);
  }

  error(): void {
    this.tone(180, 110, 0.09, 'square', 0.055);
  }
}

export const retroAudio = new RetroAudio();
