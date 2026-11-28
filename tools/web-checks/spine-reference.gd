extends SceneTree
# Sample the installed engine and its Spine extension at t=0, with no room scripts or timers.
func _initialize():
    call_deferred("measure")

func measure_layout(key, groups, lookup):
    var poses = {}
    if groups.is_empty(): return poses
    var visuals = load("res://geometry/" + key.get_file()).instantiate()
    root.add_child(visuals)
    var center = visuals.get_node(lookup.center).global_position
    for group in groups:
        var parent = visuals.get_node(group)
        var bounds = parent.get_node(lookup.bounds)
        var intent = parent.get_node(lookup.intent).position
        poses[group] = {"bounds":[bounds.global_position.x,bounds.global_position.y,bounds.size.x,bounds.size.y],
                "centerPos":[center.x,center.y],"intentPos":[intent.x,intent.y]}
    visuals.free()
    return poses

func measure():
    var args = OS.get_cmdline_user_args()
    if not ProjectSettings.load_resource_pack(args[0], false):
        quit(1)
        return
    var scenes = JSON.parse_string(FileAccess.get_file_as_string(args[1]))
    var lookup = JSON.parse_string(FileAccess.get_file_as_string("res://lookups.json"))
    var result = {}
    for key in scenes:
        result[key] = {"skeletons":{}, "layout":measure_layout(key,scenes[key].poses,lookup)}
        for owner in scenes[key].skeletons:
            var desc = scenes[key].skeletons[owner]
            var sprite = ClassDB.instantiate("SpineSprite")
            sprite.skeleton_data_res = load("res://" + desc.resource)
            var nodes = {owner: sprite}
            var paths = desc.nodes.keys()
            paths.sort()
            for path in paths:
                var entry = desc.nodes[path]
                var node = ClassDB.instantiate(entry.kind)
                for prop in entry.properties:
                    var value = entry.properties[prop]
                    node.set(prop, Vector2(value[0], value[1]) if value is Array else value)
                nodes[path.get_base_dir()].add_child(node)
                nodes[path] = node
            root.add_child(sprite)
            var skeleton = sprite.get_skeleton()
            var data = skeleton.get_data()
            if data.find_skin(desc.skin):
                skeleton.set_skin_by_name(desc.skin)
                skeleton.set_slots_to_setup_pose()
            var names = data.get_animations().map(func(a): return a.get_name())
            var anim = desc.animation if names.has(desc.animation) else ""
            if desc.primary:
                anim = ""
                for pref in ["idle_loop","idle","Idle","loop"]:
                    if names.has(pref):
                        anim = pref
                        break
                if not anim:
                    for pref in ["idle","loop"]:
                        for n in names:
                            if not n.begins_with("_") and pref in n.to_lower():
                                anim = n
                                break
                        if anim: break
            if not anim and names: anim = names[0]
            if anim: sprite.get_animation_state().set_animation(anim, true, 0)
            sprite.get_animation_state().apply(skeleton)
            skeleton.set_time(0)
            skeleton.update_world_transform(1) # Spine Physics.reset discards previous simulation time.
            sprite.update_skeleton(0.0)
            var bones = []
            for b in skeleton.get_bones():
                bones.append([b.get_world_x(), b.get_world_y(), b.get_a(), b.get_b(), b.get_c(), b.get_d()])
            var mounts = {}
            for path in paths:
                if desc.nodes[path].kind == "SpineBoneNode" and desc.nodes[path].properties.get("bone_mode",0) == 0:
                    var xf = sprite.global_transform.affine_inverse() * nodes[path].global_transform
                    mounts[path] = [xf.x.x, xf.x.y, xf.y.x, xf.y.y, xf.origin.x, xf.origin.y]
            var bounds = skeleton.get_bounds()
            # A control-only skeleton (Sovereign Blade) has no mesh attachments.
            # Spine represents the empty AABB with a negative infinite extent.
            var mesh = null
            if bounds.size.x >= 0 and bounds.size.y >= 0:
                mesh = [bounds.position.x,bounds.position.y,bounds.size.x,bounds.size.y]
            result[key].skeletons[owner] = {"anim":anim,"bones":bones,"mounts":mounts,"bounds":mesh}
            sprite.free()
    var file = FileAccess.open(args[2], FileAccess.WRITE)
    file.store_string(JSON.stringify(result))
    file.close()
    quit()
