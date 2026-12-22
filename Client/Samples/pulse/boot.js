import { installEngine } from '../../../Common/GameSdk/src/engine'
// The sandbox has an opaque origin. Use the game's credential-free CORS responses
// when uploading texture sources (including Creator's bundled splash) to WebGL.
window.Image = class extends Image {
  constructor(...args) {
    super(...args)
    this.crossOrigin = 'anonymous'
  }
}
window.FlipPlay = installEngine()
System.import('./index.js').catch((e) => {
  console.error(e)
  window.dispatchEvent(new Event('error'))
})
