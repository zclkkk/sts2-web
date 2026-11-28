// Hand-written replacements for generated members whose C# semantics JS numbers cannot express (int32 overflow etc.).
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as G from './gen/sts2';
import { ext, stubOf } from './rt/core';
import { toSignal, vfs } from './rt/godot';
import { isCompleteJson } from './rt/json';
import { toTask } from './rt/task';
import { WebTween, onFrame } from './rt/tween';
import { GAME_VERSION } from './version';

const g = G as any;
ext('MegaCrit.Sts2.Core.Nodes.NGame').GetGameVersion = () => GAME_VERSION;
// v0.114 web saves made before version reporting stored an empty string on single-player wins.
const readProgress = G.ProgressState.FromSerializable;
g.ProgressState.FromSerializable = function (save: any, ctx: any) {
  for (const stats of save.CharStats ?? []) {
    if (stats.BestSingleplayerDreadWinStreakThisVersion > 0 && stats.BestSingleplayerDreadWinStreakThisVersionTag === '')
      stats.BestSingleplayerDreadWinStreakThisVersionTag = '0.114.0';
  }
  return readProgress.call(this, save, ctx);
};

// The original writes native ulong words through a pointer. Consume the same generated words in little-endian order.
g.MegaRandom.prototype.NextBytes = function (span: ArrayLike<number> & { [index: number]: number }) {
  for (let offset = 0; offset < span.length; offset += 8) {
    let word = BigInt(this.NextULong());
    for (let i = offset; i < Math.min(offset + 8, span.length); i++) {
      span[i] = Number(word & 255n);
      word >>= 8n;
    }
  }
};

/** GodotFileIo's async paths stream through FileAccessStream (a System.IO.Stream subclass); the sync paths already hit the FileAccess shim. */
const Task = ext('System.Threading.Tasks.Task') as any;
const io = g.GodotFileIo.prototype;
io.ReadFileAsync = function (path: string) { return Task.FromResult(this.ReadFile(path)); };
// Keep filenames and UTF-8 contents unchanged; backup rotation and replacement must commit together.
io.WriteFile$String_ByteArr = function (path: string, bytes: any) { void vfs.writeSave(this.GetFullPath(path), new TextDecoder().decode(Uint8Array.from(bytes))); };
io.WriteFileAsync$String_ByteArr = function (path: string, bytes: any) { return toTask(vfs.writeSave(this.GetFullPath(path), new TextDecoder().decode(Uint8Array.from(bytes)))); };

/** Save rotation only needs to know whether the previous file is complete JSON. */
g.SaveContent.IsWhole = isCompleteJson;

const saveRunHistory = g.SaveManager.prototype.SaveRunHistory;
g.SaveManager.prototype.SaveRunHistory = function (history: G.RunHistory) {
  history.BuildId = `v${GAME_VERSION}`;
  return saveRunHistory.call(this, history);
};

/** Combat replays (.mcr bug-report recordings) are written through FileAccessStream; the web build has no use for them. */
Object.defineProperty(g.CombatReplayWriter.prototype, 'IsEnabled', { get: () => false, set: () => {}, configurable: true });

/** The web runtime loads its save format directly through its JSON serializer. */
g.MigrationManager.prototype.LoadWithAggressiveRecovery = function (T: any, filePath: string, content: string) {
  try {
    const data = (ext('System.Text.Json.JsonSerializer') as any).Deserialize(T, content, g.JsonSerializationUtility.GetTypeInfo$1(T));
    return new g.ReadSaveResult().$ctor_ReadSaveResult$1(T, data);
  } catch (e: any) {
    g.Log.Error(`Could not load ${filePath}: ${e?.message ?? e}`);
    return new g.ReadSaveResult().$ctor_ReadSaveResult$2(T, g.ReadSaveStatus.JsonParseError, String(e?.message ?? e));
  }
};

/** Inert Godot nodes (stubs and the web bridge's views) still take part in frame/timer waits: GetTree() is the runtime's
 *  main loop and ToSignal() yields real awaitables (e.g. CombatStateTracker waits a frame before notifying). */
const godotObject = stubOf('Godot.GodotObject');
if (godotObject) godotObject.prototype.ToSignal = function (src: any, sig: any) { return toSignal(src, sig); };
const godotNode = stubOf('Godot.Node');
if (godotNode) godotNode.prototype.GetTree = function () { return (ext('Godot.Engine') as any).GetMainLoop(); };
/** Node.CreateTween: real tweens (timed steps, callbacks, Finished), so waits on card and creature tweens take their
 *  original time and the web views they animate move. A node is valid until it is freed. */
if (godotNode) godotNode.prototype.CreateTween = () => new WebTween();
if (godotObject) godotObject.IsInstanceValid = (o: any) => o != null && !o.$freed;
const tweenHelper = stubOf('MegaCrit.Sts2.Core.Nodes.GodotExtensions.TweenHelper');
if (tweenHelper) {
  tweenHelper.FastForwardToCompletion = (t: any) => t?.CustomStep?.(999);
  tweenHelper.AwaitFinished = (t: any, owner: any, ct: any) => {
    const outcome = ext('MegaCrit.Sts2.Core.Nodes.GodotExtensions.TweenOutcome');
    const ownerState = () => !owner || owner.$freed ? outcome.OwnerFreed :
      owner.IsInsideTree?.() === false ? outcome.OwnerExited : outcome.Finished;
    if (!t?.IsRunning?.()) return toTask(ownerState());
    if (ct?.IsCancellationRequested) return toTask(outcome.Cancelled);
    if (ownerState() !== outcome.Finished) return toTask(ownerState());
    return toTask(new Promise(resolve => {
      let completed = false;
      let unsubscribe: (() => void) | undefined;
      let registration: {Dispose():void} | undefined;
      const stop = onFrame(() => {
        const state = ownerState();
        if (!ct?.IsCancellationRequested && state === outcome.Finished && t.IsValid()) return true;
        finish(ct?.IsCancellationRequested ? outcome.Cancelled : state !== outcome.Finished ? state : outcome.Killed);
        return false;
      });
      function finish(value: number) {
        if (completed) return;
        completed = true;
        stop();
        unsubscribe?.();
        registration?.Dispose();
        resolve(owner?.$freed ? outcome.OwnerFreed : value);
      }
      if (ct?.CanBeCanceled) registration = ct.Register(() => finish(outcome.Cancelled));
      unsubscribe = t.whenFinished?.(() => finish(ownerState()));
    }));
  };
}
const nodes = stubOf('MegaCrit.Sts2.Core.Nodes.GodotExtensions.NodeUtil');
if (nodes) {
  nodes.IsValid = (node: any) => !!node && !node.$freed && !node.IsQueuedForDeletion?.();
  nodes.GetTreeOrNull = (node: any) => nodes.IsValid(node) && node.IsInsideTree?.() ? ext('Godot.Engine').GetMainLoop() : null;
}
