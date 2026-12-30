-- These functions are invoked by database triggers only.
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.set_release_time() from public, anon, authenticated;
