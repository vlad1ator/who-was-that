"use client";

// Browser Supabase client (publishable key). With RLS on and no policies,
// it can't read the contacts tables; the server store uses the secret key for that.
import { createBrowserClient } from "@supabase/ssr";

export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
  );
}
