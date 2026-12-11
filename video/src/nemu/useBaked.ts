import { useEffect, useState } from "react";
import { continueRender, delayRender } from "remotion";
import { bake, type BakeOptions, type Baked, type Cue } from "./bake";

// 書き出しは複数のタブで並べて描くので、タブごとに 1 回だけ焼き出す
const cache = new Map<string, Promise<Baked>>();

/** id ごとに 1 回だけ焼き出す。焼き出し終わるまで、そのコマの書き出しを待たせる */
export function useBaked(id: string, seconds: number, cues: Cue[], options: BakeOptions = {}): Baked | null {
  const [baked, setBaked] = useState<Baked | null>(null);
  const [handle] = useState(() => delayRender("ネムのポーズを焼き出し中: " + id, { timeoutInMilliseconds: 240_000 }));
  useEffect(() => {
    if (!cache.has(id)) cache.set(id, bake(seconds, cues, options));
    cache.get(id)!.then((b) => {
      setBaked(b);
      continueRender(handle);
    });
    // cues は id ごとに決まっているので、id だけ見る
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  return baked;
}
