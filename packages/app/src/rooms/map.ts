import { spawnActBanner, setMap, openMap, closeMap, isMapVisible, isTravelEnabled, setTravelEnabled, setDebugTravelEnabled, mapTraveling, initMarker, travelToMapCoord } from '../ui/map';
import { G, $, N } from '../game';
import { ui } from '../store';

const NMapRoom = N('Rooms.NMapRoom');
const NMapScreen = N('Screens.Map.NMapScreen');

export class MapRoomView { kind = 'maproom'; constructor(public act: any, public actIndex: number) {} }
// NMapRoom._Ready: open the map with travel enabled (the top bar's map button is disabled while it is the room)
NMapRoom.Create = (act: any, i: number) => {
  const v: any = new MapRoomView(act, i);
  setTimeout(() => { NMapScreen.Instance?.Open(); NMapScreen.Instance?.SetTravelEnabled(true); spawnActBanner(act, i); }, 0);
  return v;
};

// ------------------------------------------------------------------ map
/** NMapScreen for the rule layer and the room views: ui/map.tsx draws and runs it. */
export class MapView extends NMapScreen {
  Drawings = { GetSerializableMapDrawings: () => null, LoadDrawings() {}, ClearAllLines() {} };
  runState: any = null;
  private mapChanged = (clear: boolean) => {
    const rs = this.runState;
    if (rs?.Map) this.SetMap(rs.Map, rs.Rng.Seed, clear);
  };
  Initialize(runState: any) {
    this.detach();
    this.runState = runState;
    if (runState.GameMode === G.GameMode.Blitz) return;
    // NMapScreen.OnMapChanged: RunManager.GenerateMap assigns State.Map and raises this event.
    G.RunManager.Instance.MapChanged = $.dcombine(G.RunManager.Instance.MapChanged, this.mapChanged);
    if (runState?.Map) this.SetMap(runState.Map, runState.Rng.Seed, true);
  }
  SetMap(map: any, seed: number | bigint = 0, clearDrawings = false) { setMap(map, seed, clearDrawings); }
  Open(fromTopBar = false) { if (this.runState?.GameMode !== G.GameMode.Blitz) openMap(fromTopBar); return this; }
  Close(animateOut = true) { closeMap(animateOut); }
  get IsOpen() { return ui.mapOpen; }
  get Visible() { return isMapVisible(); }
  IsVisibleInTree() { return isMapVisible(); }
  get IsTravelEnabled() { return isTravelEnabled(); }
  SetTravelEnabled(b: boolean) { setTravelEnabled(b); }
  SetDebugTravelEnabled(b: boolean) { this.IsDebugTravelEnabled = b; setDebugTravelEnabled(b); } // TravelConsoleCmd toggles on the property
  get IsTraveling() { return mapTraveling.get(); }
  set IsTraveling(v: boolean) { mapTraveling.set(v); }
  InitMarker(coord: any) { if (this.runState?.GameMode !== G.GameMode.Blitz) initMarker(coord); }
  RefreshAllMapPointVotes() {}
  TravelToMapCoord(coord: any) { return travelToMapCoord(coord); }
  HighlightPointType() {}
  detach() {
    const manager = G.RunManager.Instance;
    manager.MapChanged = $.dremove(manager.MapChanged, this.mapChanged);
    this.runState = null;
  }
  CleanUp() { this.detach(); if (G.RunManager.Instance.IsSingleplayerOrFakeMultiplayer) G.CombatManager.Instance.Unpause(); }
}
export const mapView = new MapView();
