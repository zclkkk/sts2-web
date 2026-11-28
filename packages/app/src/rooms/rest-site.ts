import { N, list, $, G } from '../game';
import { invalidate, ui } from '../store';
import { seenFtue, showFtue } from '../ui/ftue';
import { play, TR, EZ, safeGet, canceled } from '../bridge/support';
import { view } from '../view';
import { extinguishRestFire, shakeRestCharacter } from '../render/scene';

const NRestSiteRoom = N('Rooms.NRestSiteRoom');
const NMapScreen = N('Screens.Map.NMapScreen');

/**
 * NRestSiteRoom (ui/rest.tsx draws it): the options fade in; a pick disables them and runs the option through the
 * synchronizer, then the choices fade out while the option's post-select effect plays, the fire goes out when nothing
 * is left, and only then is the proceed button (and travel) enabled.
 */
export class RestSiteView extends NRestSiteRoom {
  kind = 'rest';
  options: any[] = [];
  optionsGen = 0;
  disabled = false;
  private exiting = false;
  private readonly lifetime = new $.CancellationTokenSource();
  fireOut = false;
  proceedOn = false;
  /** Choices screen alpha, header / choices hidden for the first visit's FTUE, the description text, alpha and y. */
  fx = { ChoicesA: 1, IntroA: 1, DescA: 0, DescY: 513 };
  introHidden = false;
  description = '';
  paint?: () => void;
  private descTween: any = null;
  private descPosTween: any = null;
  private choicesTween: any = null;
  characterAnims: any[];
  constructor(public room: any, public runState: any) {
    super();
    const NRestSiteCharacter = N('RestSite.NRestSiteCharacter');
    this.characterAnims = list(runState.Players).map((p: any, index) => {
      const c = $.dummy(NRestSiteCharacter);
      c.$_Player = p;
      c.Shake = () => shakeRestCharacter(index);
      return c;
    });
    this.updateOptions();
    void this.showFtueIfNeeded();
  }
  get Options() { return this.room.Options; }
  get Characters() { return this.characterAnims; }
  get ProceedButton() {
    return {
      IsEnabled: this.proceedOn,
      Disable: () => { this.proceedOn = false; invalidate(); },
      Enable: () => { this.proceedOn = true; invalidate(); },
    };
  }
  private updateOptions() { this.options = list(this.room.Options); this.optionsGen++; invalidate(); }
  private async showFtueIfNeeded() {
    if (seenFtue('rest_site_ftue')) return;
    this.introHidden = true;
    await G.Cmd.Wait$2(0.5);
    if (this.exiting) return;
    this.introHidden = false;
    this.fx.IntroA = 0;
    const t = play(this, new $.WebTween());
    t.TweenProperty(this.fx, 'intro_a', 1, 0.5);
    void showFtue('rest_site_ftue', 'REST_SITE_FTUE');
    invalidate();
  }
  IsInsideTree() { return NRestSiteRoom.Instance === this; }
  DisableOptions() { this.disabled = true; invalidate(); }
  BeforeExitingRoom() { this.exiting = true; this.DisableOptions(); }
  dispose() {
    this.BeforeExitingRoom();
    this.lifetime.Cancel();
    this.descTween?.Kill();
    this.descPosTween?.Kill();
    this.choicesTween?.Kill();
    if (NRestSiteRoom.Instance === this) NRestSiteRoom.Instance = null;
  }
  EnableOptions() { if (!this.exiting) { this.disabled = false; invalidate(); } }
  AnimateDescriptionDown() { this.descPosTween?.Kill(); this.descPosTween = play(this, new $.WebTween()); this.descPosTween.TweenProperty(this.fx, 'desc_y', 885 - view.oy, 0.8).SetTrans(TR.Expo).SetEase(EZ.Out); }
  AnimateDescriptionUp() { this.descPosTween?.Kill(); this.descPosTween = play(this, new $.WebTween()); this.descPosTween.TweenProperty(this.fx, 'desc_y', 513, 0.8).SetTrans(TR.Expo).SetEase(EZ.Out); }
  SetText(text: string) { this.descTween?.Kill(); this.fx.DescA = 1; this.description = text; this.paint?.(); invalidate(); }
  FadeOutOptionDescription() { this.descTween?.Kill(); this.descTween = play(this, new $.WebTween()); this.descTween.TweenProperty(this.fx, 'desc_a', 0, 1).SetEase(EZ.Out).SetTrans(TR.Expo).From(1); }
  GetButtonForOption() { return null; }
  GetCharacterForPlayer(p: any) { return this.characterAnims.find((c) => c.Player === p) ?? null; }
  /** NRestSiteButton.SelectOption. */
  async select(option: any) {
    const i = this.options.indexOf(option);
    if (i < 0 || this.disabled || !option.IsEnabled) return;
    this.DisableOptions();
    let ok = false;
    try {
      ok = await G.RunManager.Instance.RestSiteSynchronizer.ChooseLocalOption(i);
      if (ok && !this.exiting) await this.AfterSelectingOption(option);
    } catch (error) {
      if (!canceled(error)) throw error;
    } finally {
      if (!ok && ui.room === this) { await new Promise((r) => requestAnimationFrame(r)); this.EnableOptions(); }
    }
  }
  /** AfterSelectingOptionAsync. */
  async AfterSelectingOption(option: any) {
    this.choicesTween?.Kill();
    const hide = (this.choicesTween = play(this, new $.WebTween()));
    hide.TweenProperty(this.fx, 'choices_a', 0, 0.5);
    const vfx = option.DoLocalPostSelectVfx(this.lifetime.Token);
    if (!list(G.RunManager.Instance.RestSiteSynchronizer.GetLocalOptions()).length && !this.fireOut) { this.fireOut = true; extinguishRestFire(); invalidate(); }
    await Promise.all([N('GodotExtensions.TweenHelper').AwaitFinished(hide, this, this.lifetime.Token), vfx]);
    if (this.exiting) return;
    this.updateOptions();
    this.EnableOptions();
    this.showProceed();
    if (this.options.length) {
      const show = (this.choicesTween = play(this, new $.WebTween()));
      show.TweenProperty(this.fx, 'choices_a', 1, 0.5).SetEase(EZ.Out).SetTrans(TR.Cubic);
    }
  }
  /** ShowProceedButton: only after an option (or with none left) — travel is enabled with it. */
  showProceed() { if (!this.exiting && !this.proceedOn) { this.proceedOn = true; NMapScreen.Instance?.SetTravelEnabled(true); invalidate(); } }
  proceed() { G.RunManager.Instance.Proceed(); }
}
NRestSiteRoom.Create = (room: any, rs: any) => {
  const v = new RestSiteView(room, rs);
  NRestSiteRoom.Instance = v;
  // OnActiveScreenUpdated: a rest site with no options left (a reload after resting) can be left at once
  if (!v.options.length) v.showProceed();
  return v;
};
