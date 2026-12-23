import unreal, json, traceback
try:
    LSE = unreal.LevelSequenceEditorBlueprintLibrary
    world = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem).get_editor_world()
    out = {"fps":24, "sequences":{}}
    for n in ['CAM_alto_lontana','CAM_corte','CAM_interni','CAM_mulino','TR_alto_to_corte','TR_alto_to_mulino']:
        seq = unreal.load_asset('/Game/MolassiClips/'+n)
        b = seq.get_bindings()[0]
        LSE.open_level_sequence(seq)
        start, end = seq.get_playback_start(), seq.get_playback_end()
        rng = unreal.SequencerScriptingRange(has_start_value=True, has_end_value=True, inclusive_start=start, exclusive_end=end)
        bound = unreal.SequencerTools.get_bound_objects(world, seq, [b], rng)
        actors = [o for bo in bound for o in bo.bound_objects]
        cam = actors[0] if actors else None
        frames=[]
        if cam:
            for i in range(start, end):
                LSE.set_current_time(i)
                LSE.refresh_current_level_sequence()
                l = cam.get_actor_location(); r = cam.get_actor_rotation()
                f = r.get_forward_vector(); u = r.get_up_vector()
                frames.append([round(l.x,2),round(l.y,2),round(l.z,2), round(f.x,6),round(f.y,6),round(f.z,6), round(u.x,6),round(u.y,6),round(u.z,6)])
            c = cam.get_cine_camera_component()
            info = {"frames":frames, "camera":cam.get_actor_label(), "focal":c.current_focal_length, "sensorW":c.filmback.sensor_width, "sensorH":c.filmback.sensor_height}
        else:
            info = {"frames":[], "camera":None}
        out["sequences"][n]=info
        print(n, len(frames), info['camera'], info.get('focal'), frames[0][:3] if frames else '', frames[-1][:3] if frames else '')
    LSE.close_level_sequence()
    open(r'C:/Users/User27/AppData/Local/Temp/claude/s/007353857835/scratchpad/cameras.json','w').write(json.dumps(out))
except Exception:
    print(traceback.format_exc())
