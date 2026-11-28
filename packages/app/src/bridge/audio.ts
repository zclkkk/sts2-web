import * as audio from '../audio';
import { N, list, G } from '../game';
import { ui } from '../store';

// ------------------------------------------------------------------ audio (FMOD event paths → audio.ts)
export const NAudioManager = N('Audio.NAudioManager');
export const NRunMusicController = N('Audio.NRunMusicController');
export class AudioManagerView extends NAudioManager {
  // PlayOneShot(path, volume) | PlayOneShot(path, parameters, volume)
  PlayOneShot(path: string, a?: any, b?: any) {
    const params = a && typeof a === 'object' ? Object.fromEntries(a as Iterable<[string, number]>) : undefined; // Dictionary<string, float>
    audio.playOneShot(path, typeof a === 'number' ? a : typeof b === 'number' ? b : 1, params);
  }
  PlayLoop(path: string, usesLoopParam = true) { audio.playLoop(path, usesLoopParam); }
  StopLoop(path: string) { audio.stopLoop(path); }
  StopAllLoops() { audio.stopAllLoops(); }
  SetParam(path: string, param: string, value: number) { audio.setLoopParam(path, param, value); }
  PlayMusic(path: string) { audio.playMusic(path); }
  UpdateMusicParameter(param: string, label: string) { audio.setMusicParam(param, label); }
  StopMusic() { audio.stopMusic(); }
}
/** NRunMusicController without the FMOD proxy: act track + Progress sections + ambience. */
class MusicControllerView extends NRunMusicController {
  runState: any = null;
  track = '';
  SetRunState(rs: any) { this.runState = rs; }
  UpdateMusic() {
    const act = this.runState?.Act;
    if (!act) return;
    const opts = list(act.BgMusicOptions);
    if (!opts.length) return;
    const i = new G.Rng().$ctor_Rng$2(this.runState.Rng.Seed, 'bg_music').NextInt$2(0, opts.length);
    if (this.track === opts[i]) return;
    this.track = opts[i];
    audio.playMusic(this.track);
    audio.setMusicProgress(0);
    this.UpdateAmbience();
  }
  PlayCustomMusic(ev: string) { audio.stopMusic(); audio.playMusic(ev); }
  StopCustomMusic() { audio.stopMusic(); if (this.track) { audio.playMusic(this.track); audio.setMusicProgress(7); } }
  UpdateCustomTrack() {} // music_controller_proxy.gd has no update_custom_track: the game's _proxy.Call fails, a no-op there too
  UpdateAmbience() {
    const rs = this.runState;
    let amb = rs?.Act?.AmbientSfx ?? '';
    const enc = rs?.CurrentRoom?.Encounter;
    if (enc?.HasAmbientSfx) amb = enc.AmbientSfx;
    audio.setAmbience(amb);
  }
  UpdateTrack() {
    const rs = this.runState, room = rs?.CurrentRoom;
    if (!room) return;
    const T = G.RoomType, t = room.RoomType;
    let p = 0; // MusicProgressTrack
    if (G.RoomTypeExtensions?.IsCombatRoom?.(t) && !G.CombatManager.Instance.IsInProgress) p = 7;
    else if (t === T.Shop) p = 2; else if (t === T.RestSite) p = 3; else if (t === T.Treasure) p = 5; else if (t === T.Monster) p = 1;
    else if (t === T.Event) p = room.CanonicalEvent instanceof G.AncientEventModel ? 0 : 4;
    else if (t === T.Elite || t === T.Boss) p = 6;
    audio.setMusicProgress(p);
    if (t === T.RestSite) audio.setCampfire(0); // update_campfire_ambience(0): CampfireState.On
  }
  UpdateMusicParameter(label: string, value: number) { audio.setMusicParam(label, value); }
  ToggleMerchantTrack() { audio.setMusicProgress(ui.mapOpen ? 9 : 2); }
  TriggerEliteSecondPhase() { audio.setMusicProgress(8); }
  TriggerCampfireGoingOut() { audio.setCampfire(1); } // CampfireState.Off
  StopMusic() { this.track = ''; audio.setMusicProgress(0); audio.stopMusic(); audio.stopAmbience(); }
}
export const musicController = new MusicControllerView();
