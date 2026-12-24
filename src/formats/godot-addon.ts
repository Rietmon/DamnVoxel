/**
 * The Godot 4 importer that comes with every exported level: an editor plugin that opens a
 * `.voxlevel` as a scene, with each model of the map instanced from its GLB. Text files, copied
 * into the project together with the level.
 */

const CONFIG = `[plugin]

name="DamnVoxel levels"
description="Opens .voxlevel files exported from DamnVoxel as scenes"
author="DamnVoxel"
version="1.0"
script="plugin.gd"
`;

const PLUGIN = `@tool
extends EditorPlugin

var importer: EditorImportPlugin


func _enter_tree() -> void:
	importer = preload("import_level.gd").new()
	add_import_plugin(importer)


func _exit_tree() -> void:
	remove_import_plugin(importer)
	importer = null
`;

const IMPORTER = `@tool
extends EditorImportPlugin
## Builds a scene from a DamnVoxel level map: a node per group, an instance of its GLB per object.


func _get_importer_name() -> String:
	return "damnvoxel.level"


func _get_visible_name() -> String:
	return "DamnVoxel level"


func _get_recognized_extensions() -> PackedStringArray:
	return ["voxlevel"]


func _get_save_extension() -> String:
	return "scn"


func _get_resource_type() -> String:
	return "PackedScene"


func _get_priority() -> float:
	return 1.0


func _get_import_order() -> int:
	# After the GLB files (IMPORT_ORDER_SCENE = 100) the level is made of.
	return 200


func _get_preset_count() -> int:
	return 1


func _get_preset_name(_preset: int) -> String:
	return "Default"


func _get_import_options(_path: String, _preset: int) -> Array[Dictionary]:
	return []


func _get_option_visibility(_path: String, _option: StringName, _options: Dictionary) -> bool:
	return true


func _import(source: String, save_path: String, _options: Dictionary,
		_platforms: Array[String], _generated: Array[String]) -> Error:
	var data: Variant = JSON.parse_string(FileAccess.get_file_as_string(source))
	if not data is Dictionary or data.get("format") != "damnvoxel-level":
		push_error("%s is not a DamnVoxel level" % source)
		return ERR_FILE_CORRUPT
	var models: Array[PackedScene] = []
	for model: Dictionary in data["models"]:
		var path := source.get_base_dir().path_join(model["file"])
		var scene := load(path) as PackedScene
		if scene == null:
			push_error("%s: cannot load %s" % [source, path])
			return ERR_CANT_OPEN
		models.append(scene)
	var root := Node3D.new()
	root.name = _node_name(data.get("name", "Level"))
	for item: Dictionary in data["nodes"]:
		_add(item, root, root, models)
	var packed := PackedScene.new()
	var error := packed.pack(root)
	root.free()
	if error != OK:
		return error
	return ResourceSaver.save(packed, "%s.%s" % [save_path, _get_save_extension()])


func _add(item: Dictionary, parent: Node, root: Node, models: Array[PackedScene]) -> void:
	var node: Node3D
	if item.has("model"):
		node = models[int(item["model"])].instantiate(PackedScene.GEN_EDIT_STATE_INSTANCE)
	else:
		node = Node3D.new()
	var p: Array = item["position"]
	var q: Array = item["rotation"]
	var s: Array = item["scale"]
	var basis := Basis(Quaternion(q[0], q[1], q[2], q[3]).normalized())
	basis = basis * Basis.from_scale(Vector3(s[0], s[1], s[2]))
	node.transform = Transform3D(basis, Vector3(p[0], p[1], p[2]))
	node.name = _node_name(item["name"])
	parent.add_child(node, true)
	node.owner = root
	for child: Dictionary in item.get("children", []):
		_add(child, node, root, models)


func _node_name(text: String) -> String:
	var name := text.validate_node_name()
	return name if name != "" else "Node"
`;

const README = `DamnVoxel level

*.voxlevel      the map (JSON): where every model stands
models/*.glb    the models, each standing on its pivot
addons/         the importer for Godot 4

Godot: copy everything into the project, turn on "DamnVoxel levels" in
Project > Project Settings > Plugins, then open the .voxlevel like a scene.

The map, for other engines (right-handed, Y up, one unit per voxel times the
size chosen on export):
  models  name and file of each model
  nodes   a tree: name, position [x, y, z], rotation as a quaternion
          [x, y, z, w], scale [x, y, z] (-1 on X: mirrored), and either
          "model" (an index into models) or "children"
`;

export function godotAddon(): { name: string; data: Uint8Array }[] {
  const text = (s: string) => new TextEncoder().encode(s);
  return [
    { name: 'addons/damnvoxel_level/plugin.cfg', data: text(CONFIG) },
    { name: 'addons/damnvoxel_level/plugin.gd', data: text(PLUGIN) },
    { name: 'addons/damnvoxel_level/import_level.gd', data: text(IMPORTER) },
    { name: 'README.txt', data: text(README) },
  ];
}
