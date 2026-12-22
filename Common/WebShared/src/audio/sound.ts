// The host owns the output and can cut it immediately.
export class Sound {
  private ctx?: AudioContext
  private voices = new Set<OscillatorNode>()
  muted = true
  enable() {
    if (!window.AudioContext) return
    this.ctx ??= new AudioContext()
    this.muted = false
    void this.ctx.resume().catch(() => {
      this.muted = true
    })
  }
  silence() {
    for (const voice of this.voices) {
      voice.stop()
      voice.disconnect()
    }
    this.voices.clear()
  }
  toggle() {
    if (this.muted) this.enable()
    else {
      this.silence()
      this.muted = true
    }
  }
  note(midi: number) {
    const ctx = this.ctx
    if (!ctx || this.muted || ctx.state !== 'running' || this.voices.size >= 6) return
    const osc = ctx.createOscillator(),
      vol = ctx.createGain(),
      t = ctx.currentTime
    osc.frequency.value = 440 * 2 ** ((midi - 69) / 12)
    vol.gain.setValueAtTime(0.001, t)
    vol.gain.exponentialRampToValueAtTime(0.09, t + 0.008)
    vol.gain.exponentialRampToValueAtTime(0.0001, t + 0.23)
    osc.connect(vol).connect(ctx.destination)
    this.voices.add(osc)
    osc.onended = () => {
      this.voices.delete(osc)
      osc.disconnect()
      vol.disconnect()
    }
    osc.start()
    osc.stop(t + 0.24)
  }
}
