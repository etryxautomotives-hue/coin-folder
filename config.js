// From Supabase > Project Settings > API Keys. Both are safe to publish:
// the database rules decide who can read what. NEVER put a secret key here.
// Leave empty to type them in on the phone instead.
export const SUPABASE_URL = "https://rorpcofovdvjzxugkdnj.supabase.co";
export const SUPABASE_KEY = "sb_publishable_TNHEYSvNh9QfAWty44aROQ_XyeGHXeO";
// The address in invitations, reset links and grade links. The old GitHub address keeps working, but isn't handed out any more.
export const HOME = location.hostname.endsWith(".github.io") ? "https://esergo.pages.dev/" : location.origin + location.pathname;
