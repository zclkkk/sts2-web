// Game shell: the non-UI parts of NGame (startup, starting runs) re-expressed over the transpiled rule layer.
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as G from './gen/sts2';
import './overrides';
import { ext, headless } from './rt/core';

const g = G as any;

/** External enums the app hands back to the rule layer (NGame.ScreenShake / ScreenShakeTrauma). cs2ts emits these as
 *  `$.ext(...)` constants inside gen/sts2.ts but does not re-export them; shell.ts is where hand-written exports live. */
export const ShakeStrength: any = ext('MegaCrit.Sts2.Core.Nodes.Vfx.Utilities.ShakeStrength');
export const ShakeDuration: any = ext('MegaCrit.Sts2.Core.Nodes.Vfx.Utilities.ShakeDuration');

export interface InitOptions {
  /** Headless tests: no timers, instant waits, mock save store. */
  test?: boolean;
}

let initialized = false;
let startupSaveIssue: 'progress' | 'settings' | undefined;
export function initGame(opts: InitOptions = {}) {
  if (initialized) return startupSaveIssue;
  initialized = true;
  // The browser and headless runner format synchronously on one JS thread.
  g.SmartSettings.IsThreadSafeMode = false;
  if (opts.test) {
    g.TestMode.IsOn = true;
    headless.on = true;
  }
  // NGame.GameStartup: very early setup (settings, mod scan) then the essential half. Very early is async because
  // mod loading is; its state is set synchronously, so the essential phase can follow right away.
  Promise.resolve(g.OneTimeInitialization.ExecuteVeryEarly()).catch((e: unknown) => console.error('very early init', e));
  g.OneTimeInitialization.ExecuteEssential();
  const sm = g.SaveManager.Instance;
  sm.InitProfileId();
  const progress = sm.InitProgressData(), prefs = sm.InitPrefsData();
  const failed = (result: any) => result && !result.Success && result.Status !== g.ReadSaveStatus.FileNotFound;
  if (failed(progress)) startupSaveIssue = 'progress';
  else if (failed(g.OneTimeInitialization.SettingsReadResult) || failed(prefs)) startupSaveIssue = 'settings';
  return startupSaveIssue;
}

export interface NewRunOptions {
  character: any;
  seed: string;
  unlockState?: G.UnlockState;
  ascension?: number;
  modifiers?: any[];
  gameMode?: G.GameMode;
  rotatingDread?: boolean;
  isCustom?: boolean;
  shouldSave?: boolean;
  /** Daily runs: the day (DateTimeOffset) the run belongs to (RunState.DailyTime, daily score). */
  dailyTime?: any;
  /** Called where NGame.StartRun swaps in the NRun scene (the web app binds its views there). */
  attach?: (runState: any) => void;
}

/** NCharacterSelectScreen + NGame.StartNewSingleplayerRun minus scene/asset loading. Resolves once act 1's map is ready. */
export async function startNewSingleplayerRun(o: NewRunOptions) {
  const unlockState = o.unlockState ?? g.SaveManager.Instance.GenerateUnlockStateFromProgress();
  const mode = o.gameMode ?? g.GameMode.Standard;
  const player = g.Player.CreateForNewRun$CharacterModel_UnlockState_UInt64(o.character, unlockState, 1);
  player.ExtraFields.IsPlayingRotatingCharacter = mode === g.GameMode.Dread && !!o.rotatingDread;
  // StartRunLobby.BeginRunLocally: act selection uses its own RNG stream seeded from the run seed.
  const actRng = new g.Rng().$ctor_Rng$2(g.StringHelper.GetDeterministicHashCode(o.seed), 'act_selection');
  const acts = Array.from(g.ActModel.GetRandomList(actRng, unlockState, false)).map((a: any) => a.ToMutable());
  const ascension = mode === g.GameMode.Dread ? g.AscensionManager.GetMaxAllowed(mode) : g.AscensionManager.ClampToMode(mode, o.ascension ?? 0);
  const runState = g.RunState.CreateForNewRun([player], acts, o.modifiers ?? [], mode, o.isCustom ?? false, ascension, o.seed);
  const rm = g.RunManager.Instance;
  rm.SetUpNewSingleplayer(runState, o.shouldSave ?? false, o.dailyTime ?? null);
  await rm.FinalizeStartingRelics();
  rm.Launch();
  o.attach?.(runState);
  await rm.EnterAct(0, false);
  return runState;
}

/**
 * NMainMenu "Continue" + NGame.LoadRun without scenes: rebuild the run from the saved SerializableRun and re-enter
 * the latest map point. `attach` runs where NGame swaps in the NRun scene (the web app binds its views there).
 * Returns null when there is no readable save.
 */
export async function continueSavedRun(attach?: (runState: any) => void) {
  const sm = g.SaveManager.Instance;
  if (!sm.HasRunSave) return null;
  const res = sm.LoadRunSave();
  if (!res?.Success || !res.SaveData) return null;
  const save = res.SaveData;
  const runState = g.RunState.FromSerializable(save);
  const rm = g.RunManager.Instance;
  await rm.SetUpSavedSingleplayer(runState, save);
  rm.Launch();
  attach?.(runState);
  await rm.GenerateMap();
  await rm.LoadIntoLatestMapCoord(g.AbstractRoom.FromSerializable$SerializableRoom_IRunState(save.PreFinishedRoom, runState));
  return runState;
}

// neutral locales whose language the game ships under its ISO 639-2 code (Chinese, Portuguese and Spanish are regional)
const NEUTRAL: Record<string, string> = { en: 'eng', de: 'deu', fr: 'fra', it: 'ita', ja: 'jpn', ko: 'kor', pl: 'pol', ru: 'rus', th: 'tha', tr: 'tur' };
/**
 * The game language for the device's locales (navigator.languages, most preferred first), by the rules of
 * PlatformUtil.GetThreeLetterLanguageCode (zh → zhs unless Traditional, pt-BR → ptb) plus Steam's spanish / latam split.
 * Locales the game does not ship (zh-Hant, pt-PT, …) are skipped; English when none matches.
 */
export function platformLanguage(locales: readonly string[]): string {
  for (const locale of locales) {
    const [lang, ...sub] = locale.toLowerCase().split(/[-_]/);
    if (lang === 'zh') { if (!sub.some((s) => s === 'hant' || s === 'tw' || s === 'hk' || s === 'mo')) return 'zhs'; }
    else if (lang === 'pt') { if (!sub.includes('pt')) return 'ptb'; }
    else if (lang === 'es') return sub.length === 0 || sub.includes('es') ? 'spa' : 'esp';
    else if (NEUTRAL[lang]) return NEUTRAL[lang];
  }
  return 'eng';
}

/** NMainMenu.AbandonRun: count the saved run as a loss in progress/history, then delete it. */
export function abandonSavedRun() {
  const sm = g.SaveManager.Instance;
  const res = sm.HasRunSave ? sm.LoadRunSave() : null;
  if (res?.Success && res.SaveData) {
    try {
      sm.UpdateProgressWithRunData(res.SaveData, false);
      g.RunHistoryUtilities.CreateRunHistoryEntry(res.SaveData, false, true, res.SaveData.PlatformType);
    } catch (e) { g.Log.Error(`Failed to record abandoned run: ${e}`); }
  }
  sm.DeleteCurrentRun();
}

/**
 * NTreasureRoomRelicCollection.AnimateRelicAwards without the animation: every awarded relic is obtained by its
 * player and moved to the fallback pool of the others. Subscribe it to TreasureRoomRelicSynchronizer.RelicsAwarded.
 */
export function obtainTreasureRelics(results: any) {
  for (const r of Array.from(results ?? []) as any[]) {
    g.TaskHelper.RunSafely(g.RelicCmd.Obtain$3(r.relic.ToMutable(), r.player, -1));
    for (const p of Array.from(r.player.RunState.Players) as any[]) if (p !== r.player) p.RelicGrabBag.MoveToFallback(r.relic);
  }
}
