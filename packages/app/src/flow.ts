// App-level flow: starting runs, returning to menu. Mirrors NGame without scene loading.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { G, list } from './game';
import { SeedHelper } from '@sts2/core';
import { ui, invalidate, clearOverlays } from './store';
import { attachRun, detachRun } from './bridge';
import { loc } from './i18n';
import { resetCombatUi } from './ui/combat';
import { resetMap } from './ui/map';
import { stopMusic, stopAmbience, stopAllLoops, playOneShot } from './audio';
import { transitionView } from './ui/transition';

const stopAudio = () => { stopMusic(); stopAmbience(); stopAllLoops(); };

export let run: any = null;
function resetUi() {
  clearOverlays();
  ui.screen = 'run';
  ui.room = null;
  ui.gameOver = null;
  resetMap();
  resetCombatUi();
  invalidate();
}
export interface RunOptions { ascension?: number; mode?: number; rotatingDread?: boolean; seed?: string | null; modifiers?: any[]; dailyTime?: any }
/** NCharacterSelectScreen / NCustomRunScreen / NDailyRunScreen → NGame.StartNewSingleplayerRun. */
export async function startRun(character: any, o: RunOptions = {}) {
  const seed = o.seed || new URLSearchParams(location.search).get('seed') || SeedHelper.GetRandomSeed();
  resetUi();
  ui.menuStack = [];
  if (G.RandomCharacter && character instanceof G.RandomCharacter) character = rollRandomCharacter();
  const mode = o.mode ?? (o.dailyTime ? G.GameMode.Daily : G.GameMode.Standard);
  const progress = G.SaveManager.Instance.Progress;
  if (mode === G.GameMode.Standard && o.ascension != null) progress.GetOrCreateCharacterStats(character.Id).PreferredAscension = o.ascension;
  if (mode === G.GameMode.Blitz && o.ascension != null) progress.PreferredBlitzAscension = o.ascension;
  if (mode === G.GameMode.Dread) progress.PreferredDreadRotatingTickboxOnSingleplayer = !!o.rotatingDread;
  await G.startNewSingleplayerRun({
    character, seed, shouldSave: true, unlockState: G.UnlockState.all,
    gameMode: mode, rotatingDread: o.rotatingDread, ascension: o.ascension, modifiers: o.modifiers ?? [], dailyTime: o.dailyTime,
    attach: (rs: any) => { run = rs; attachRun(rs); },
  });
  invalidate();
}
/** NCharacterSelectScreen.RollRandomCharacter: any unlocked character. */
function rollRandomCharacter() {
  const unlocked = list(G.UnlockState.all.Characters);
  return unlocked[Math.floor(Math.random() * unlocked.length)];
}
/**
 * NMainMenu.OnContinueButtonPressedAsync: the character's wipe (sfx + transition material), then rebuild the saved run,
 * re-enter its latest map point and fade in.
 */
export async function continueRun() {
  stopMusic();
  const save = (() => { try { return G.SaveManager.Instance.LoadRunSave()?.SaveData; } catch { return null; } })();
  const ch = (() => { try { return G.ModelDb.GetById(G.CharacterModel, save.Players[0].CharacterId); } catch { return null; } })();
  if (ch) {
    playOneShot(ch.CharacterTransitionSfx);
    await transitionView.FadeOut(0.8, ch.CharacterSelectTransitionPath);
  }
  resetUi();
  ui.menuStack = [];
  const rs = await G.continueSavedRun((runState: any) => { run = runState; attachRun(runState); });
  if (!rs) { ui.screen = 'menu'; ui.toast = loc('main_menu_ui', 'INVALID_SAVE_POPUP.description_run'); }
  invalidate();
  await transitionView.FadeIn();
}
export function abandonRun() { G.abandonSavedRun(); invalidate(); }
/** NGame.ReturnToMainMenu: fade to black, clean up the run, load the main menu (which fades itself in). */
export async function toMenu() {
  await transitionView.FadeOut();
  try { G.RunManager.Instance.CleanUp(true); } catch (e) { console.warn(e); }
  detachRun();
  clearOverlays();
  run = null;
  ui.screen = 'menu';
  ui.room = null;
  ui.gameOver = null;
  resetMap();
  ui.live = false;
  ui.menuStack = [];
  resetCombatUi();
  stopAudio();
  invalidate();
}
