/**
 * TODO(backend): real crowd data via Supabase.
 *
 * This is a stub showing the shape of a real implementation. To turn it on:
 *
 * 1. `npm install @supabase/supabase-js`
 * 2. Create the table (SQL editor):
 *
 *      create table answers (
 *        id         bigint generated always as identity primary key,
 *        puzzle_id  int    not null,
 *        round      int    not null,
 *        player_id  uuid   not null,          -- random id kept in localStorage
 *        answer_key text,                     -- "city:2643743", "country:FRA", or null
 *        label      text,
 *        lat        double precision not null,
 *        lng        double precision not null,
 *        created_at timestamptz default now(),
 *        unique (puzzle_id, round, player_id) -- one answer per player per round
 *      );
 *      alter table answers enable row level security;
 *      create policy "anyone can read"   on answers for select using (true);
 *      create policy "anyone can insert" on answers for insert with check (true);
 *
 *    For scale, add a view or RPC that returns pre-aggregated counts per
 *    answer_key plus a sample of ~2,000 points for the heatmap instead of every row.
 *
 * 3. Set VITE_CROWD_BACKEND=supabase, VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
 *    in .env.local, then uncomment the client code below.
 *
 * Early on, with few real players, consider blending in SimulatedCrowdStore
 * answers until a round has ~200 real ones, so rarity scores aren't noisy.
 */
import type { CrowdAnswer, CrowdStore } from './CrowdStore';
import { getLocalSubmission, saveLocalSubmission } from './localSubmissions';

// import { createClient } from '@supabase/supabase-js';
// const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY);

function playerId(): string {
  let id = localStorage.getItem('elsewhere:v1:player');
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem('elsewhere:v1:player', id);
  }
  return id;
}

export class SupabaseCrowdStore implements CrowdStore {
  async getAnswers(puzzleId: number, round: number): Promise<CrowdAnswer[]> {
    // const { data, error } = await supabase
    //   .from('answers')
    //   .select('answer_key, label, lat, lng, player_id')
    //   .eq('puzzle_id', puzzleId)
    //   .eq('round', round)
    //   .limit(5000);
    // if (error) throw error;
    // const me = playerId();
    // return data.map((r) => ({ key: r.answer_key, label: r.label, lat: r.lat, lng: r.lng, own: r.player_id === me }));
    void playerId;
    const own = getLocalSubmission(puzzleId, round);
    return own ? [own] : [];
  }

  async submitAnswer(puzzleId: number, round: number, answer: CrowdAnswer): Promise<void> {
    saveLocalSubmission(puzzleId, round, answer);
    // await supabase.from('answers').upsert({
    //   puzzle_id: puzzleId, round, player_id: playerId(),
    //   answer_key: answer.key, label: answer.label, lat: answer.lat, lng: answer.lng,
    // }, { onConflict: 'puzzle_id,round,player_id' });
  }
}
