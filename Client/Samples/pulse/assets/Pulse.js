import {
  director,
  game,
  Director,
  Canvas,
  Camera,
  Node,
  Graphics,
  UITransform,
  Color,
  Layers,
  view,
  ResolutionPolicy,
} from 'cc'
director.once(Director.EVENT_AFTER_SCENE_LAUNCH, () => {
  view.setDesignResolutionSize(720, 1280, ResolutionPolicy.SHOW_ALL)
  const scene = director.getScene()
  const stage = new Node('Pulse')
  stage.layer = Layers.Enum.UI_2D
  stage.parent = scene
  stage.addComponent(UITransform).setContentSize(720, 1280)
  stage.setPosition(360, 640, 0)
  const cam = new Node('Main Camera')
  cam.parent = stage
  cam.setPosition(0, 0, 1000)
  const camera = cam.addComponent(Camera)
  camera.projection = Camera.ProjectionType.ORTHO
  camera.visibility = Layers.Enum.UI_2D
  camera.far = 2000
  camera.orthoHeight = 640
  camera.clearColor = new Color(22, 17, 48, 255)
  stage.addComponent(Canvas).cameraComponent = camera
  const gfx = stage.addComponent(Graphics)
  let running = false,
    phase = 0,
    points = 0
  window.FlipPlay.attach((raw) => {
    const msg = JSON.parse(raw)
    if (msg.type === 'run') {
      running = msg.mode !== 'pause'
      if (msg.fresh) points = phase = 0
    }
    if (msg.type === 'input' && msg.phase === 'down' && Math.abs(Math.cos(phase)) < 0.3)
      window.FlipPlay.setScore(++points)
    if (msg.type === 'dispose') running = false
  })
  director.on(Director.EVENT_BEFORE_UPDATE, () => {
    if (!running) return
    phase += Math.min(game.deltaTime, 0.06) * 2.2
    gfx.clear()
    gfx.fillColor = new Color(94, 208, 235, 255)
    gfx.circle(0, 0, 150)
    gfx.fill()
    gfx.fillColor = new Color(22, 17, 48, 255)
    gfx.circle(0, 0, 128)
    gfx.fill()
    gfx.fillColor = new Color(255, 200, 81, 255)
    gfx.circle(0, 0, 138 + Math.cos(phase) * 120)
    gfx.strokeColor = gfx.fillColor
    gfx.lineWidth = 10
    gfx.stroke()
    for (let i = 0; i < points % 10; i++) {
      gfx.circle(i * 38 - 150, -310, 12)
      gfx.fill()
    }
  })
})
