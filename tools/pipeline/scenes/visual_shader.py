#!/usr/bin/env python3
"""VisualShader resources → what Godot draws them with: the generated shader code and the default textures.

A VisualShader resource stores `code`: the text VisualShader::_update_shader generated from its node graph when the
editor saved it, and what the runtime regenerates on load. Checked for every VisualShader graph in the original pack (31,
.tres and inline sub-resources) against Godot 4.6 regenerating them with the stored code stripped: identical up to float
formatting (`= 1` / `= 1.0`) and 4.6's extra `depth_test_default` render mode on the two spatial ones — so the stored
code is used as is, and the graph is not re-generated here.

What the code does not carry: textures fixed on VisualShaderNodeTexture nodes (source SOURCE_TEXTURE). _update_shader
passes them as default texture parameters (Shader::set_default_texture_parameter) named by make_unique_id:
"tex_" + the stage prefix + "_" + node id, e.g. `uniform sampler2D tex_frg_40;`.

"""
import re

# VisualShader::Type prefixes (make_unique_id's typepre) of the stages a canvas_item / spatial shader generates
PREFIX = {'vertex': 'vtx', 'fragment': 'frg', 'light': 'lgt'}


def is_visual(sh):
    return isinstance(sh, dict) and sh.get('type') == 'VisualShader'


def default_textures(vs):
    """{uniform name: texture value (as the scene parser gives it)} for the graph's Texture nodes with a fixed texture."""
    out = {}
    for k, node in vs.items():
        m = re.match(r'nodes/(\w+)/(\d+)/node$', k)
        if not m or m.group(1) not in PREFIX or not isinstance(node, dict): continue
        if node.get('type') == 'VisualShaderNodeTexture' and int(node.get('source', 0) or 0) == 0 and node.get('texture'):
            out[f'tex_{PREFIX[m.group(1)]}_{m.group(2)}'] = node['texture']
    return out
