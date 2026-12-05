import { storeLive } from "@/lib/env";
import { MemoryStore, seedDemo } from "@/lib/store/memory";
import { SupabaseStore } from "@/lib/store/supabase";
import type { Store } from "@/lib/store/types";

// One store per server process. Memory mode seeds a few fictional people once.
const g = globalThis as unknown as { __wwtStore?: Store; __wwtSeeded?: Promise<void> };

export async function getStore(): Promise<Store> {
  if (!g.__wwtStore) {
    if (storeLive()) {
      g.__wwtStore = new SupabaseStore();
    } else {
      const mem = new MemoryStore();
      g.__wwtStore = mem;
      if (process.env.SEED_DEMO !== "0") g.__wwtSeeded = seedDemo(mem);
    }
  }
  if (g.__wwtSeeded) await g.__wwtSeeded;
  return g.__wwtStore;
}

/** For tests. */
export function _setStore(s: Store | undefined) {
  g.__wwtStore = s;
  g.__wwtSeeded = undefined;
}
