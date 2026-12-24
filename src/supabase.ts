import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://asnsqhkvkumdwtrahpkq.supabase.co';

const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_PlXNQOBhRtk33WDeOdybtA_ysRU_Pdv';

export const supabase = createClient(
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY
);
