import { createClient } from '@supabase/supabase-js';

const CLIENT_OPTIONS = {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
};

export function createPublicSupabaseClient(config) {
  const url = config?.supabase?.url;
  const key = config?.supabase?.publishableKey;
  if (!url || !key) {
    throw new Error('SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY are required.');
  }
  return createClient(url, key, CLIENT_OPTIONS);
}

export function createServerSupabaseClient(config) {
  const url = config?.supabase?.url;
  const secretKey = config?.supabase?.secretKey;
  if (!url || !secretKey) {
    throw new Error(
      'SUPABASE_URL and SUPABASE_SECRET_KEY are required on the server when DB_PROVIDER=supabase. ' +
        'Add SUPABASE_SECRET_KEY to .env.local from Supabase Dashboard -> Settings -> API Keys.'
    );
  }
  return createClient(url, secretKey, CLIENT_OPTIONS);
}

/**
 * Checks connectivity against the hosted Supabase project.
 * Uses the secret key when configured on the server; otherwise falls back to the publishable key
 * and reads the public `todos` connection-check table.
 */
export async function checkSupabaseConnection(config) {
  const hasSecret = Boolean(config?.supabase?.url && config?.supabase?.secretKey);
  const hasPublishable = Boolean(config?.supabase?.url && config?.supabase?.publishableKey);

  if (!hasSecret && !hasPublishable) {
    return {
      ok: false,
      mode: 'unconfigured',
      table: null,
      rows: [],
      error: 'SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY are not configured.',
    };
  }

  try {
    if (hasSecret) {
      const client = createServerSupabaseClient(config);
      const { data, error } = await client.from('projects').select('id, name, status').limit(5);
      if (!error) {
        return { ok: true, mode: 'server', table: 'projects', rows: data || [], error: null };
      }
      // Fall through to todos if projects table isn't created yet
      const todosRes = await client.from('todos').select('id, title, created_at').limit(5);
      if (!todosRes.error) {
        return { ok: true, mode: 'server', table: 'todos', rows: todosRes.data || [], error: null };
      }
      return { ok: false, mode: 'server', table: 'projects', rows: [], error: error.message };
    }

    const client = createPublicSupabaseClient(config);
    const { data, error } = await client.from('todos').select('id, title, created_at').limit(5);
    if (error) {
      return { ok: false, mode: 'publishable', table: 'todos', rows: [], error: error.message };
    }
    return { ok: true, mode: 'publishable', table: 'todos', rows: data || [], error: null };
  } catch (err) {
    return {
      ok: false,
      mode: hasSecret ? 'server' : 'publishable',
      table: null,
      rows: [],
      error: err?.message || String(err),
    };
  }
}
