extends Node
# Add as an autoload or to a persistent node. Connect these signals to your HUD.
signal points_changed(points: int)
signal reply(id: int, result: Dictionary)

var bridge
var listener
var playing := false
var held := false
var points := 0
var milliseconds := 0.0

func _ready() -> void:
    if not OS.has_feature("web"):
        return
    bridge = JavaScriptBridge.get_interface("FlipGame")
    if bridge == null:
        return
    listener = JavaScriptBridge.create_callback(_receive)
    bridge.attach(listener)

func _process(delta: float) -> void:
    if playing:
        milliseconds += delta * 1000

func _receive(args: Array) -> void:
    var event = JSON.parse_string(args[0])
    match event.type:
        "run":
            playing = event.mode == "play"
            get_tree().paused = event.mode == "pause"
            AudioServer.set_bus_mute(0, event.muted)
            if event.started or event.fresh:
                points = 0
                milliseconds = 0.0
                held = false
                points_changed.emit(points)
        "input":
            if event.phase == "down":
                _tap()
        "gamepad":
            var down = event.connected and event.buttons.size() > 0 and event.buttons[0] > 0.5
            if down and not held:
                _tap()
            held = down
        "result":
            reply.emit(int(event.id), event.result)
        "dispose":
            playing = false

func _tap() -> void:
    if not playing or points >= 3:
        return
    points += 1
    bridge.setScore(points)
    points_changed.emit(points)
    if points == 3:
        bridge.request(1, JSON.stringify({"kind":"score", "board":"taps", "score":points}))
        bridge.request(2, JSON.stringify({"kind":"level", "level":"trial", "passed":true,
            "durationMs":maxi(1, roundi(milliseconds))}))
