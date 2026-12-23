-- Remove the temporary connection check table after verifying Supabase connectivity.

drop table if exists public.todos;
