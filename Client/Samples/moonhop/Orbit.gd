extends Node2D

var bridge
var listener
var playing := false
var demo := true
var angle := 0.0
var goal := 2.0
var points := 0
var glow := 0.0

func _ready():
    if OS.has_feature("web"):
        bridge = JavaScriptBridge.get_interface("FlipPlay")
        listener = JavaScriptBridge.create_callback(_receive)
        bridge.attach(listener)

func _receive(args):
    var msg = JSON.parse_string(args[0])
    match msg.type:
        "run":
            playing = msg.mode != "pause"
            demo = msg.mode == "demo"
            if msg.fresh:
                angle = 0.0
                goal = 2.0
                points = 0
        "input":
            if msg.phase == "down" and playing and not demo:
                _catch_star()
        "dispose":
            playing = false

func _catch_star():
    if abs(angle_difference(angle, goal)) < 0.42:
        points += 1
        goal = fmod(goal + 1.82 + sin(points) * 0.58, TAU)
        glow = 1
        bridge.setScore(points)

func _process(delta):
    if playing:
        angle = fmod(angle + min(delta, 0.08) * 1.85, TAU)
        if demo and abs(angle_difference(angle, goal)) < 0.12:
            _catch_star()
        glow = max(0.0, glow - delta * 2)
        queue_redraw()

func _draw():
    var size := get_viewport_rect().size
    var center := size * Vector2(0.5,0.45)
    var radius := minf(size.x,size.y)*0.30
    for i in 60:
        draw_circle(Vector2(fmod(i*0.618,1.0),fmod(i*i*0.17,1.0))*size, radius*0.006, Color("7daee0"))
    draw_circle(center,radius*1.22,Color("151e44"))
    draw_arc(center,radius,0,TAU,120,Color("4b76ac"),maxf(2.0,radius*0.015),true)
    draw_circle(center,radius*(0.45+glow*0.15),Color("205575"))
    draw_circle(center,radius*0.36,Color("49a99e"))
    draw_string(ThemeDB.fallback_font,center+Vector2(-radius*0.5,radius*0.1),str(points),HORIZONTAL_ALIGNMENT_CENTER,radius,int(radius*0.3))
    var star := center+Vector2.from_angle(goal)*radius
    for i in 4:
        draw_line(star,star+Vector2.from_angle(i*PI/2)*radius*0.17,Color("ffd479"),radius*0.044,true)
    draw_circle(star,radius*0.085,Color("ffeeaa"))
    var moon := center+Vector2.from_angle(angle)*radius
    draw_circle(moon,radius*0.14,Color("edffff"))
    draw_circle(moon-Vector2.ONE*radius*0.044,radius*0.063,Color("c0dfef"))
