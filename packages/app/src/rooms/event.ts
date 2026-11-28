import { G, list, $, N } from '../game';
import { type CombatRoomView } from '../combat/room-view';
import { FakeMerchantView } from './merchant';
import { invalidate } from '../store';
import { safeGet, SceneSubscriptions } from '../bridge/support';

const NEventRoom = N('Rooms.NEventRoom');
const NCombatRoom = N('Rooms.NCombatRoom');

/**
 * NEventRoom.SetupLayout for ancients: one dialogue picked (chaotic RNG) from those valid for this character's and
 * everyone's visit counts, with the act-1 name filled in.
 */
function ancientDialogue(ev: any, rs: any): any[] {
  try {
    const ch = ev.Owner.Character, id = ch.Id;
    const stats = G.SaveManager.Instance.Progress.GetStatsForAncient(ev.Id);
    const valid = ev.DialogueSet.GetValidDialogues(id, stats?.GetVisitsAs(id) ?? 0, stats?.TotalVisits ?? 0, !list(ev.AnyCharacterDialogueBlacklist).includes(ch));
    const lines = list(G.Rng.Chaotic.NextItem(G.AncientDialogue, valid).Lines);
    for (const l of lines) l.LineText?.Add$String_LocString('Act1Name', rs.Acts[0].Title);
    return lines;
  } catch (e) { console.warn('ancient dialogue', e); return []; }
}
/**
 * NEventRoom and its layout (NEventLayout / NAncientEventLayout / NCombatEventLayout): ui/event.tsx draws it. SetupLayout
 * sets the portrait and title, waits 0.2 s, then the description (typewriter) and the options (sliding in); a pick
 * clears the options until the event's next state, and the event's BeforeChosen / combat start disable them.
 * A Custom-layout event (the Fake Merchant) gets its own scene instead (`custom`, ui/shop.tsx) and no layout.
 */
export class EventRoomView extends NEventRoom {
  kind = 'event';
  combat: CombatRoomView | null = null;
  layout: 'default' | 'ancient' | 'combat' | 'custom';
  custom: FakeMerchantView | null = null;
  title = '';
  description = '';
  descGen = 0;
  options: any[] = [];
  optionsGen = 0;
  disabled = false;
  /** Options were cleared by a pick and the next state has not come yet (the coverage harness waits on it). */
  choosing = false;
  portraitChildren: {path: string; x: number; y: number}[] = [];
  portraitRevision = 0;
  portrait: string | null = null;
  /** NCombatEventLayout.HideEventVisuals: the event's text and options go once its combat starts. */
  hidden = false;
  /** NAncientEventLayout dialogue: lines shown one at a time; the options come with the last one. */
  dialogue: any[] = [];
  line = 0;
  ready = false;
  Layout: any;
  private disposed = false;
  private optionSubscriptions = new SceneSubscriptions();
  dispose() {
    this.disposed = true;
    this.subscriptions.clear();
    this.optionSubscriptions.clear();
    this.custom?.dispose();
    if (this.custom && this.event.Node === this.custom) this.event.Node = null;
    if (NEventRoom.Instance === this) NEventRoom.Instance = null;
  }
  private subscriptions = new SceneSubscriptions();
  constructor(public event: any, public runState: any, public preFinished: boolean) {
    super();
    const L = G.EventLayoutType;
    this.layout = event?.LayoutType === L.Ancient ? 'ancient' : event?.LayoutType === L.Combat ? 'combat' : event?.LayoutType === L.Custom ? 'custom' : 'default';
    // NCombatEventLayout.SetEvent: a visual-only combat room with the event's creatures
    if (this.layout === 'combat') this.combat = NCombatRoom.Create(event.CreateCombatRoomVisuals(runState.Players, runState.Act), G.CombatRoomMode.VisualOnly);
    const view = this;
    this.Layout = {
      SetPortrait: (t: any) => view.SetPortrait(t),
      RemoveNodesOnPortrait() { view.portraitChildren = []; view.portraitRevision++; invalidate(); },
      AddVfxAnchoredToPortrait(node: any) {
        view.portraitChildren.push({ path: node.SceneFilePath, x: node.Position.X, y: node.Position.Y });
        view.portraitRevision++;
        invalidate();
      },
      get OptionButtons() { return []; },
      DisableEventOptions: () => { view.disabled = true; invalidate(); },
    };
  }
  get EmbeddedCombatRoom() { return this.combat; }
  SetPortrait(t: any) { this.portrait = safeGet(() => t?.ResourcePath ?? null, null); invalidate(); }
  private refresh = () => {
    this.setDescription();
    if (this.layout === 'ancient') this.dialogue = [];
    this.setOptions();
  };
  private enteringCombat = () => { this.disabled = true; if (this.layout === 'combat') this.hidden = true; invalidate(); };
  /** NEventRoom._Ready → SetupLayout. */
  async setup() {
    const ev = this.event;
    if (this.layout === 'custom') {
      // _Ready: the event's scene becomes its node (SetNode → ICustomEventNode.Initialize, then the scene's _Ready);
      // SetupLayout finds no NEventLayout and returns
      this.custom = new FakeMerchantView();
      ev.SetNode(this.custom);
      this.custom.ready();
      invalidate();
      return;
    }
    // Layout.SetEvent: the portrait (default layout), then EventModel.OnRoomEnter
    if (this.layout === 'default') {
      this.portrait = safeGet(() => ev.InitialPortraitPath, null);
      if (ev.VfxPath) this.portraitChildren.push({ path: ev.VfxPath, x: G.EventModel.VfxOffset.X, y: G.EventModel.VfxOffset.Y });
    }
    safeGet(() => ev.OnRoomEnter(), undefined);
    this.title = safeGet(() => ev.Title.GetFormattedText(), '');
    this.subscriptions.on(ev, 'StateChanged', this.refresh);
    this.subscriptions.on(ev, 'EnteringEventCombat', this.enteringCombat);
    invalidate();
    await G.Cmd.Wait$2(0.2);
    if (this.disposed) return;
    this.setDescription();
    if (this.layout === 'ancient' && !this.preFinished) { this.dialogue = ancientDialogue(ev, this.runState); this.line = 0; }
    this.setOptions();
    this.ready = true;
    invalidate();
  }
  private setDescription() {
    const ev = this.event;
    const d = ev.Description ?? new G.LocString().$ctor_LocString('events', 'ERROR.description');
    if (!safeGet(() => d.Exists(), true)) return;
    safeGet(() => { ev.Owner.Character.AddDetailsTo(d); d.Add$String_Boolean('IsMultiplayer', ev.Owner.RunState.Players.length > 1); ev.DynamicVars.AddTo(d); }, undefined);
    this.description = safeGet(() => d.GetFormattedText(), '');
    this.descGen++;
  }
  private setOptions() {
    const ev = this.event;
    let opts = list(ev.CurrentOptions);
    if (ev.IsFinished) opts = [new G.EventOption().$ctor_EventOption$EventModel_FuncTask_String_Boolean_Boolean_IHoverTipArr(ev, NEventRoom.Proceed, 'PROCEED', false, true, [])];
    this.optionSubscriptions.clear();
    for (const o of opts) this.optionSubscriptions.on(o, 'BeforeChosen', (opt: any) => { if (!opt.IsProceed) { this.disabled = true; invalidate(); } return $.Task.CompletedTask; });
    this.options = opts;
    this.optionsGen++;
    this.disabled = false;
    this.choosing = false;
    invalidate();
  }
  /** NEventRoom.OptionButtonClicked. */
  OptionButtonClicked(option: any, index: number) {
    if (option.IsLocked || G.RunManager.Instance.IsChangingRooms) return;
    if (option.IsProceed) { G.TaskHelper.RunSafely(option.Chosen()); return; }
    if (!this.event.IsShared) { this.options = []; this.choosing = true; }
    G.RunManager.Instance.EventSynchronizer.ChooseLocalOption(index);
    invalidate();
  }
  choose(i: number) { const o = this.options[i]; if (o && !this.disabled) this.OptionButtonClicked(o, i); }
  proceed() { NEventRoom.Proceed(); }
}
NEventRoom.Create = (ev: any, rs: any, pre: boolean) => { const v = new EventRoomView(ev, rs, pre); NEventRoom.Instance = v; void v.setup(); return v; };
// NEventRoom.Proceed: enable travel, open the map
NEventRoom.Proceed = () => { G.RunManager.Instance.Proceed(); return $.Task.CompletedTask; };
