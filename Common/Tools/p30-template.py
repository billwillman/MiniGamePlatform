"""Build an isolated Godot 4.6.1 single-thread 2D web template for moonhop."""
import argparse
import hashlib
import json
import re
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile


def build():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--emsdk", default=os.environ.get("EMSDK"))
    cli.add_argument("--jobs", type=int, default=min(12, os.cpu_count() or 1))
    cli.add_argument("--orbit", action="store_true", help="P40 2D Orbit-only template with vector score")
    args = cli.parse_args()
    if not args.emsdk or args.jobs < 1:
        cli.error("Set --emsdk to an activated SDK directory and --jobs to a positive count")
    sdk = Path(args.emsdk).resolve()
    config = sdk / ".emscripten"
    if not config.is_file():
        cli.error(f"Missing {config}")
    root = Path(__file__).resolve().parents[2] / "test-results" / ("p40" if args.orbit else "p30")
    root.mkdir(exist_ok=True, parents=True)
    archive = root / "godot-4.6.1-stable.tar.xz"
    if args.orbit and not archive.is_file() and (root.parent / "p30" / archive.name).exists():
        shutil.copyfile(root.parent / "p30" / archive.name,archive)
    if not archive.is_file():
        url = "https://github.com/godotengine/godot/releases/download/4.6.1-stable/" + archive.name
        subprocess.run(["curl", "-fsSL", "--retry", "2", "--max-time", "180", url, "-o", archive], check=True)
    # Godot 4.6.1-stable SHA512-SUMS.txt, checked before extraction.
    expected = ("b2062e98337203a39cb0a7af704da6113f232f4645e0d557efb1f77790d6e39f"
                "c2b219369778af6a5877e0746b400b812b3a4bdcf21a4cc82133b36a0ced0e78")
    if hashlib.sha512(archive.read_bytes()).hexdigest() != expected:
        raise ValueError(f"Godot source checksum mismatch: {archive}")
    source = root / "godot-4.6.1-stable"
    if not (source / "SConstruct").is_file():
        subprocess.run(["tar", "-xf", archive], cwd=root, check=True)
    # EM_CACHE is isolated. A second -I path pointing into the shared SDK
    # shadows libc++ with C headers. Let em++ supply its own sysroot.
    detect = source / "platform/web/detect.py"
    original = detect.read_text(encoding="utf-8")
    patched = original.replace("env.Append(CPPPATH=[emscripten_include_path])", "")
    if patched != original:
        detect.write_text(patched, encoding="utf-8")
    env = dict(os.environ, EMSDK=str(sdk), EM_CACHE=str(root / "em-cache"), EM_CONFIG=str(config))
    paths = [sdk / "upstream/emscripten", *sorted((sdk / "node").glob("*")), Path(sys.executable).parent]
    if os.name == "nt":
        # Long inherited PATH values can exceed the command processor's limit.
        windows = Path(os.environ["SystemRoot"])
        paths.extend([windows / "system32", windows])
    else:
        paths.append(os.environ["PATH"])
    env["PATH"] = os.pathsep.join(map(str, paths))
    subprocess.run([shutil.which("emcc", path=env["PATH"]) or "emcc", "--version"], env=env, check=True)
    flags = """
        platform=web target=template_release threads=no disable_3d=yes disable_advanced_gui=yes
        modules_enabled_by_default=no module_gdscript_enabled=yes module_text_server_fb_enabled=yes
        module_freetype_enabled=yes disable_physics_2d=yes disable_physics_3d=yes
        disable_navigation_2d=yes disable_navigation_3d=yes javascript_eval=yes
        lto=full optimize=size scu_build=yes scu_limit=8 debug_symbols=no
    """.split()
    if args.orbit:
        # Static allow list only for this Node2D scene. The editor and general export stay untouched.
        keep = set("""Node CanvasItem Node2D PackedScene SceneTree SceneState Viewport Window
          ViewportTexture Texture Texture2D Material CanvasItemMaterial Shader ShaderMaterial
          Font FontFile FontVariation Theme ThemeDB StyleBox StyleBoxFlat StyleBoxLine StyleBoxEmpty StyleBoxTexture Control ImageTexture CanvasLayer
          SceneTreeTimer Timer World2D Environment SceneReplicationConfig""".split())
        registry = (source / "scene/register_scene_types.cpp").read_text(encoding="utf-8")
        disabled = set(re.findall(r"GDREGISTER_[A-Z_]+\((\w+)\)", registry)) - keep
        # Orbit calls no socket, physics, audio effect or pathfinding API.
        for directory in ("core", "servers"):
            path = source / directory / ("register_" + directory.rstrip("s") + "_types.cpp")
            registered = set(re.findall(r"GDREGISTER_[A-Z_]+\((\w+)\)",path.read_text(encoding="utf-8")))
            disabled |= {name for name in registered if name.startswith(("AudioEffect","AudioStreamGenerator","StreamPeer","PacketPeer","TCPServer","UDPServer","AStar","Physics","Navigation","RD","MovieWriter","CameraFeed","XR","PCKPacker","TLSOptions","GDExtension","AESContext","HashingContext"))}
        # No direct server calls from the scene. Strip only the unused script
        # reflection tables in this temporary build, keep native rendering.
        for subsystem in ("rendering","audio","display","text"):
            path = source / "servers" / subsystem / (subsystem + "_server.cpp")
            data = path.read_text(encoding="utf-8")
            declaration = "void " + subsystem.title() + "Server::_bind_methods() {"
            if declaration not in data:
                raise ValueError("Unexpected source version: " + str(path))
            if declaration + "\n\treturn;" not in data:
                path.write_text(data.replace(declaration, declaration + "\n\treturn;"),encoding="utf-8")
        # Restrict the variant script API to the functions used by this isolated,
        # immutable export. Keep Variant's allocation, constants and constructors.
        path = source / "core/variant/variant_call.cpp"
        data = path.read_text(encoding="utf-8")
        for name in ("string", "math", "array", "misc"):
            start = data.index("static void _register_variant_builtin_methods_" + name + "() {")
            end = data.index("\n}", start)
            section = data[start:end]
            if name == "string":
                pos = section.index("bind_string_method(length, sarray(), varray());")
                section = section[:section.index(";",pos)+1]
            else:
                section = section[:section.index("{")+1]
                if name == "math":
                    section += '\n\tbind_static_method(Vector2, from_angle, sarray("angle"), varray());'
            data = data[:start] + section + data[end:]
        path.write_text(data, encoding="utf-8")
        # No direct script calls to editor, GUI, image or input mapping services.
        # Keep class registrations and all underlying native implementations.
        cut = {
            "scene/resources/font": ["Font", "FontFile", "FontVariation"],
            "scene/resources/environment": ["Environment"],
            "scene/gui/control": ["Control"],
            "scene/main/window": ["Window"],
            "scene/main/viewport": ["Viewport"],
            "core/core_bind": ["Geometry2D","Geometry3D","Marshalls","ClassDB","Thread","ResourceSaver"],
            "scene/resources/theme": ["Theme"],
            "core/io/image": [],
            "core/io/file_access": [],
            "core/input/input": [],
            "core/config/project_settings": [],
            "core/variant/variant_utility": [],
        }
        # Start from pristine definitions for reproducibility across profile changes.
        with tarfile.open(archive,"r:xz") as tf:
            for relative, classes in cut.items():
                path = source / (relative+".cpp")
                data = tf.extractfile(path.relative_to(root).as_posix()).read().decode()
                for name in classes:
                    method = "void " + name + "::_bind_methods() {"
                    start = data.index(method)+len(method)
                    end = data.index("\n}",start)
                    signals = [line for line in data[start:end].splitlines() if line.strip().startswith("ADD_SIGNAL(")]
                    if any(not s.endswith(";") for s in signals):
                        raise ValueError("Unexpected signal formatting in "+str(path))
                    data = data[:start] + "\n" + "\n".join(signals) + data[end:]
                if data != path.read_text(encoding="utf-8"):
                    path.write_text(data,encoding="utf-8")
        profile = root / "moonhop.build"
        profile.write_text(json.dumps({"disabled_classes":sorted(disabled)}),encoding="utf-8")
        flags += ["build_profile="+str(profile), "optimize=size_extra","deprecated=no",
                  "module_freetype_enabled=no", "ccflags=-Oz", "linkflags=-Oz"]
    subprocess.run([sys.executable, "-m", "SCons", f"-j{args.jobs}", *flags], cwd=source, env=env, check=True)
    template = source / "bin/godot.web.template_release.wasm32.nothreads.zip"
    print(template, template.stat().st_size)


if __name__ == "__main__":
    build()
