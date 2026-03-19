import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { hasRequiredHashtag } from '@/lib/hashtag-filter';

export const dynamic = 'force-dynamic';
export const maxDuration = 60; // 60 seconds to stay safe

function adminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

export async function GET(req: Request) {
  try {
    const supa = adminClient();
    const url = new URL(req.url);
    // Force weekly + postdate mode
    const interval = 'weekly' as const;
    const mode = url.searchParams.get('mode') || 'postdate';
    const respectHashtags = url.searchParams.get('respect_hashtags') === '1';
    const snapshotsOnly = url.searchParams.get('snapshots_only') !== '0';
    let startISO = url.searchParams.get('start');
    let endISO = url.searchParams.get('end');
    const daysQ = Number(url.searchParams.get('days')||'0');
    const windowDays = ([7,28,60] as number[]).includes(daysQ) ? daysQ : 0;
    if (mode==='accrual' && windowDays>0) {
      const end = new Date();
      const start = new Date(); start.setUTCDate(end.getUTCDate()-(windowDays-1));
      startISO = start.toISOString().slice(0,10);
      endISO = end.toISOString().slice(0,10);
    }
    if (!startISO || !endISO) {
      const end = new Date();
      const start = new Date();
      start.setDate(end.getDate()-30);
      startISO = start.toISOString().slice(0,10);
      endISO = end.toISOString().slice(0,10);
    }

    // Helper available for both modes: derive IG usernames for a campaign
    const deriveIGUsernamesForCampaign = async (client: ReturnType<typeof adminClient>, campaignId: string): Promise<string[]> => {
      // 1) Prefer explicit campaign IG participants
      try {
        const { data: igParts } = await client
          .from('campaign_instagram_participants')
          .select('instagram_username')
          .eq('campaign_id', campaignId);
        const arr = (igParts||[]).map((r:any)=> String(r.instagram_username||'')
          .trim().replace(/^@+/, '').toLowerCase()).filter(Boolean);
        if (arr.length) return Array.from(new Set(arr));
      } catch {}
      // 2) Fallback to employee_instagram_participants
      try {
        const { data: empIg } = await client
          .from('employee_instagram_participants')
          .select('instagram_username')
          .eq('campaign_id', campaignId);
        const arr = (empIg||[]).map((r:any)=> String(r.instagram_username||'')
          .trim().replace(/^@+/, '').toLowerCase()).filter(Boolean);
        if (arr.length) return Array.from(new Set(arr));
      } catch {}
      // 3) Derive from TikTok participants' owners -> IG usernames
      try {
        const { data: ttParts } = await client
          .from('campaign_participants')
          .select('tiktok_username')
          .eq('campaign_id', campaignId);
        const ttHandles = (ttParts||[]).map((r:any)=> String(r.tiktok_username||'')
          .trim().replace(/^@+/, '').toLowerCase()).filter(Boolean);
        if (ttHandles.length) {
          const owners = new Set<string>();
          // explicit mapping table user_tiktok_usernames
          try {
            const { data: mapRows } = await client
              .from('user_tiktok_usernames')
              .select('user_id, tiktok_username')
              .in('tiktok_username', ttHandles);
            for (const r of mapRows||[]) owners.add(String((r as any).user_id));
          } catch {}
          // users.tiktok_username direct
          try {
            const { data: userRows } = await client
              .from('users')
              .select('id')
              .in('tiktok_username', ttHandles);
            for (const r of userRows||[]) owners.add(String((r as any).id));
          } catch {}
          if (owners.size) {
            const ids = Array.from(owners);
            const set = new Set<string>();
            try {
              const { data: igMap } = await client
                .from('user_instagram_usernames')
                .select('instagram_username, user_id')
                .in('user_id', ids);
              for (const r of igMap||[]) {
                const u = String((r as any).instagram_username||'').trim().replace(/^@+/, '').toLowerCase();
                if (u) set.add(u);
              }
            } catch {}
            try {
              const { data: igUsers } = await client
                .from('users')
                .select('instagram_username, id')
                .in('id', ids);
              for (const r of igUsers||[]) {
                const u = String((r as any).instagram_username||'').trim().replace(/^@+/, '').toLowerCase();
                if (u) set.add(u);
              }
            } catch {}
            if (set.size) return Array.from(set);
          }
        }
      } catch {}
      // 4) Last fallback: employees in this campaign (employee_groups) -> IG aliases/profiles
      try {
        const { data: eg } = await client
          .from('employee_groups')
          .select('employee_id')
          .eq('campaign_id', campaignId);
        const empIds = Array.from(new Set((eg||[]).map((r:any)=> String(r.employee_id))));
        if (empIds.length) {
          const set = new Set<string>();
          try {
            const { data: igMap } = await client
              .from('user_instagram_usernames')
              .select('instagram_username, user_id')
              .in('user_id', empIds);
            for (const r of igMap||[]) {
              const u = String((r as any).instagram_username||'').trim().replace(/^@+/, '').toLowerCase();
              if (u) set.add(u);
            }
          } catch {}
          try {
            const { data: igUsers } = await client
              .from('users')
              .select('instagram_username, id')
              .in('id', empIds);
            for (const r of igUsers||[]) {
              const u = String((r as any).instagram_username||'').trim().replace(/^@+/, '').toLowerCase();
              if (u) set.add(u);
            }
          } catch {}
          if (set.size) return Array.from(set);
        }
      } catch {}
      return [];
    };

    // Accrual mode: kept for backward compatibility but simplified (no historical data)
    if (mode === 'accrual') {
      const start = startISO!; const end = endISO!;
      // keys (daily)
      const keys:string[] = []; const ds=new Date(start+'T00:00:00Z'); const de=new Date(end+'T00:00:00Z'); for (let d=new Date(ds); d<=de; d.setUTCDate(d.getUTCDate()+1)) keys.push(d.toISOString().slice(0,10));

      // Helper: calculate series from post_metrics_history using LAG delta per post
      const calcSeriesPlatform = async (usernames: string[], plat: 'tiktok'|'instagram') => {
        const map = new Map<string,{views:number;likes:number;comments:number;shares:number;saves:number}>();
        if (!usernames.length) return keys.map(k => ({ date:k, views:0, likes:0, comments:0, shares:0, saves:0 }));

        const tableName = plat === 'tiktok' ? 'tiktok_post_metrics_history' : 'instagram_post_metrics_history';

        // Query post metrics history for full date range
        const { data: rows } = await supa
          .from(tableName)
          .select('post_id, play_count, like_count, comment_count, share_count, save_count, captured_at')
          .in(plat === 'tiktok' ? 'tiktok_username' : 'instagram_username', usernames)
          .gte('captured_at', start + 'T00:00:00Z')
          .lte('captured_at', end + 'T23:59:59Z')
          .order('post_id', { ascending: true })
          .order('captured_at', { ascending: true });

        // Group by post_id
        const byPost = new Map<string, any[]>();
        for (const r of rows||[]) {
          const pid = String((r as any).post_id);
          const arr = byPost.get(pid) || [];
          arr.push(r);
          byPost.set(pid, arr);
        }

        // Calculate LAG delta per post
        for (const [, snaps] of byPost.entries()) {
          snaps.sort((a, b) => new Date((a as any).captured_at).getTime() - new Date((b as any).captured_at).getTime());
          for (let i = 1; i < snaps.length; i++) {
            const prev = snaps[i-1];
            const curr = snaps[i];
            const date = new Date((curr as any).captured_at).toISOString().slice(0,10);
            if (date < start || date > end) continue;

            const deltaViews = Math.max(0, Number((curr as any).play_count||0) - Number((prev as any).play_count||0));
            const deltaLikes = Math.max(0, Number((curr as any).like_count||0) - Number((prev as any).like_count||0));
            const deltaComments = Math.max(0, Number((curr as any).comment_count||0) - Number((prev as any).comment_count||0));
            const deltaShares = Math.max(0, Number((curr as any).share_count||0) - Number((prev as any).share_count||0));
            const deltaSaves = Math.max(0, Number((curr as any).save_count||0) - Number((prev as any).save_count||0));

            const curAgg = map.get(date) || { views:0, likes:0, comments:0, shares:0, saves:0 };
            curAgg.views += deltaViews;
            curAgg.likes += deltaLikes;
            curAgg.comments += deltaComments;
            curAgg.shares += deltaShares;
            curAgg.saves += deltaSaves;
            map.set(date, curAgg);
          }
        }

        return keys.map(k => ({ date:k, ...(map.get(k) || { views:0, likes:0, comments:0, shares:0, saves:0 }) }));
      };

      // Helper: derive TikTok usernames for a campaign from employee_tiktok_participants
      const deriveTTUsernames = async (campaignId: string): Promise<string[]> => {
        const set = new Set<string>();
        try {
          const { data: participants } = await supa
            .from('employee_tiktok_participants')
            .select('tiktok_username')
            .eq('campaign_id', campaignId);
          for (const r of participants||[]) {
            const u = String((r as any).tiktok_username||'').trim().replace(/^@+/, '').toLowerCase();
            if (u) set.add(u);
          }
        } catch {}
        if (set.size === 0) {
          try {
            const { data: ttParts } = await supa
              .from('campaign_participants')
              .select('tiktok_username')
              .eq('campaign_id', campaignId);
            for (const r of ttParts||[]) {
              const u = String((r as any).tiktok_username||'').trim().replace(/^@+/, '').toLowerCase();
              if (u) set.add(u);
            }
          } catch {}
        }
        return Array.from(set);
      };

      // Helper: derive Instagram usernames for a campaign from employee_instagram_participants
      const deriveIGUsernames = async (campaignId: string): Promise<string[]> => {
        const set = new Set<string>();
        try {
          const { data: participants } = await supa
            .from('employee_instagram_participants')
            .select('instagram_username')
            .eq('campaign_id', campaignId);
          for (const r of participants||[]) {
            const u = String((r as any).instagram_username||'').trim().replace(/^@+/, '').toLowerCase();
            if (u) set.add(u);
          }
        } catch {}
        if (set.size === 0) {
          try {
            const { data: igParts } = await supa
              .from('campaign_instagram_participants')
              .select('instagram_username')
              .eq('campaign_id', campaignId);
            for (const r of igParts||[]) {
              const u = String((r as any).instagram_username||'').trim().replace(/^@+/, '').toLowerCase();
              if (u) set.add(u);
            }
          } catch {}
        }
        return Array.from(set);
      };

      // Accumulate totals while producing per-campaign series
      const groups:any[] = [];
      const totalMap = new Map<string,{views:number;likes:number;comments:number;shares:number;saves:number}>();
      const totalTTMap = new Map<string,{views:number;likes:number;comments:number;shares:number;saves:number}>();
      const totalIGMap = new Map<string,{views:number;likes:number;comments:number}>();

      // per-campaign breakdown
      const { data: campaigns } = await supa.from('campaigns').select('id, name').order('start_date', { ascending: true });
      if (campaigns && campaigns.length) {
        for (const camp of campaigns) {
          const ttHandles = await deriveTTUsernames(camp.id);
          const igHandles = await deriveIGUsernames(camp.id);

          const series_tiktok = await calcSeriesPlatform(ttHandles, 'tiktok');
          const series_instagram = await calcSeriesPlatform(igHandles, 'instagram');

          // Merge TikTok + Instagram into total series for this campaign
          const series = keys.map(k => {
            const tt = series_tiktok.find(s => s.date === k) || { views:0, likes:0, comments:0, shares:0, saves:0 };
            const ig = series_instagram.find(s => s.date === k) || { views:0, likes:0, comments:0 };
            return {
              date: k,
              views: (tt.views||0) + (ig.views||0),
              likes: (tt.likes||0) + (ig.likes||0),
              comments: (tt.comments||0) + (ig.comments||0),
              shares: tt.shares||0,
              saves: tt.saves||0,
            };
          });

          groups.push({
            id: camp.id,
            name: camp.name || camp.id,
            series,
            series_tiktok,
            series_instagram
          });

          // Accumulate totals
          for (const k of keys) {
            const tt = series_tiktok.find(s => s.date === k) || { views:0, likes:0, comments:0, shares:0, saves:0 };
            const ig = series_instagram.find(s => s.date === k) || { views:0, likes:0, comments:0 };

            const cur = totalMap.get(k) || { views:0, likes:0, comments:0, shares:0, saves:0 };
            cur.views += (tt.views||0) + (ig.views||0);
            cur.likes += (tt.likes||0) + (ig.likes||0);
            cur.comments += (tt.comments||0) + (ig.comments||0);
            cur.shares += tt.shares||0;
            cur.saves += tt.saves||0;
            totalMap.set(k, cur);

            const ttc = totalTTMap.get(k) || { views:0, likes:0, comments:0, shares:0, saves:0 };
            ttc.views += tt.views||0;
            ttc.likes += tt.likes||0;
            ttc.comments += tt.comments||0;
            ttc.shares += tt.shares||0;
            ttc.saves += tt.saves||0;
            totalTTMap.set(k, ttc);

            const igc = totalIGMap.get(k) || { views:0, likes:0, comments:0 };
            igc.views += ig.views||0;
            igc.likes += ig.likes||0;
            igc.comments += ig.comments||0;
            totalIGMap.set(k, igc);
          }
        }
      }

      // Build total arrays from maps
      let total = keys.map(k=> ({ date:k, ...(totalMap.get(k) || { views:0, likes:0, comments:0, shares:0, saves:0 }) }));
      let total_tiktok = keys.map(k=> ({ date:k, ...(totalTTMap.get(k) || { views:0, likes:0, comments:0, shares:0, saves:0 }) }));
      let total_instagram = keys.map(k=> ({ date:k, ...(totalIGMap.get(k) || { views:0, likes:0, comments:0 }) as any } as any));

      // Apply accrual cutoff to ALL platforms server-side for robustness
      const u = new URL(req.url);
      const cutoff = String(u.searchParams.get('cutoff') || process.env.ACCRUAL_CUTOFF_DATE || '2026-01-02');
      const trim = u.searchParams.get('trim') === '1';
      const zeroBefore = (arr:any[] = []) => arr.map((s:any)=> (String(s.date) <= cutoff ? { ...s, views:0, likes:0, comments:0, shares:0, saves:0 } : s));
      total = zeroBefore(total);
      total_tiktok = zeroBefore(total_tiktok);
      total_instagram = zeroBefore(total_instagram);
      if (trim) {
        const keep = (s:any)=> String(s.date) >= cutoff;
        total = total.filter(keep);
        total_tiktok = total_tiktok.filter(keep);
        total_instagram = total_instagram.filter(keep);
      }
      let maskedGroups = groups.map((g:any)=> ({
        ...g,
        series: zeroBefore(g.series||[]),
        series_tiktok: zeroBefore(g.series_tiktok||[]),
        series_instagram: zeroBefore(g.series_instagram||[]),
      }));
      if (trim) {
        const keep = (s:any)=> String(s.date) >= cutoff;
        maskedGroups = maskedGroups.map((g:any)=> ({
          ...g,
          series: (g.series||[]).filter(keep),
          series_tiktok: (g.series_tiktok||[]).filter(keep),
          series_instagram: (g.series_instagram||[]).filter(keep),
        }));
      }

      const totals = total.reduce((acc:any, s:any)=>({ views:acc.views+s.views, likes:acc.likes+s.likes, comments:acc.comments+s.comments, shares:acc.shares+s.shares, saves:acc.saves+s.saves }), { views:0, likes:0, comments:0, shares:0, saves:0 });

      return NextResponse.json({ interval: 'daily', start, end, groups: maskedGroups, total, total_tiktok, total_instagram, totals, mode:'accrual' });
    }

    // get all campaigns (groups) for post date series
    const { data: campaigns, error: cErr } = await supa
      .from('campaigns')
      .select('id, name')
      .order('start_date', { ascending: true });
    if (cErr) throw cErr;

    const groups: Array<{ id: string; name: string; series: Array<{date:string; views:number; likes:number; comments:number; shares:number; saves:number}>, series_tiktok?: Array<{date:string; views:number; likes:number; comments:number; shares:number; saves:number}>, series_instagram?: Array<{date:string; views:number; likes:number; comments:number}> }>=[];

    // accumulate total by date across groups
    const totalMap = new Map<string, { views:number; likes:number; comments:number; shares:number; saves:number }>();
    // also keep platform-separated totals for legend sync
    const totalTTMap = new Map<string, { views:number; likes:number; comments:number; shares:number; saves:number }>();
    const totalIGMap = new Map<string, { views:number; likes:number; comments:number }>();

    // helpers for zero-fill keys
    const buildKeys = (mode: 'daily'|'weekly'|'monthly', s: string, e: string): string[] => {
      const keys: string[] = [];
      const ds = new Date(s+'T00:00:00Z');
      const de = new Date(e+'T00:00:00Z');
      if (mode === 'daily') {
        for (let d = new Date(ds); d <= de; d.setUTCDate(d.getUTCDate()+1)) keys.push(d.toISOString().slice(0,10));
      } else if (mode === 'weekly') {
        const d = new Date(ds);
        const day = d.getUTCDay();
        const monday = new Date(d); monday.setUTCDate(d.getUTCDate() - ((day+6)%7));
        for (let wk = new Date(monday); wk <= de; wk.setUTCDate(wk.getUTCDate()+7)) keys.push(wk.toISOString().slice(0,10));
      } else {
        const mStart = new Date(Date.UTC(ds.getUTCFullYear(), ds.getUTCMonth(), 1));
        const mEnd = new Date(Date.UTC(de.getUTCFullYear(), de.getUTCMonth(), 1));
        for (let d = new Date(mStart); d <= mEnd; d.setUTCMonth(d.getUTCMonth()+1)) keys.push(d.toISOString().slice(0,10));
      }
      return keys;
    };
    const keys = buildKeys(interval, startISO!, endISO!);

    const aggInstagramSeries = async (handles: string[], startISO: string, endISO: string, interval: 'daily'|'weekly'|'monthly') => {
      if (!handles.length) return new Map<string, { views:number; likes:number; comments:number }>();
      const map = new Map<string, { views:number; likes:number; comments:number }>();
      const base = supa.from('instagram_posts_daily')
        .select('username, taken_at, play_count, like_count, comment_count')
        .in('username', handles)
        .gte('taken_at', startISO + 'T00:00:00Z')
        .lte('taken_at', endISO + 'T23:59:59Z');
      const { data: rows } = await base;
      for (const r of rows||[]) {
        let key: string;
        const dStr = new Date((r as any).taken_at).toISOString().slice(0,10);
        if (interval === 'monthly') {
          const d = new Date(dStr+'T00:00:00Z');
          key = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString().slice(0,10);
        } else if (interval === 'weekly') {
          const d = new Date(dStr+'T00:00:00Z');
          const day = d.getUTCDay();
          const monday = new Date(d); monday.setUTCDate(d.getUTCDate() - ((day+6)%7));
          key = monday.toISOString().slice(0,10);
        } else {
          key = dStr;
        }
        const cur = map.get(key) || { views:0, likes:0, comments:0 };
        cur.views += Number((r as any).play_count)||0;
        cur.likes += Number((r as any).like_count)||0;
        cur.comments += Number((r as any).comment_count)||0;
        map.set(key, cur);
      }
      return map;
    };

    for (const camp of campaigns || []) {
      // TikTok series via RPC
      const { data: seriesRows } = await supa
        .rpc('campaign_series_v2', {
          campaign: camp.id,
          start_date: startISO,
          end_date: endISO,
          p_interval: interval,
        } as any);
      const ttRaw = (seriesRows || []).map((r:any)=>({
        date: String(r.bucket_date),
        views: Number(r.views)||0,
        likes: Number(r.likes)||0,
        comments: Number(r.comments)||0,
        shares: Number(r.shares)||0,
        saves: Number(r.saves)||0,
      }));
      const ttMap = new Map<string, {date:string;views:number;likes:number;comments:number;shares:number;saves:number}>(ttRaw.map((s:any)=>[s.date, s]));

      // Instagram series aggregated from instagram_posts_daily for this campaign
      const igHandles = await deriveIGUsernamesForCampaign(supa, camp.id);
      const igMap = await aggInstagramSeries(igHandles, startISO!, endISO!, interval);

      // zero-fill per date key - use all data directly (no historical/realtime split)
      const series = keys.map(k => {
        const tt = ttMap.get(k) || { date:k, views:0, likes:0, comments:0, shares:0, saves:0 };
        const ig = igMap.get(k) || { views:0, likes:0, comments:0 };
        return {
          date: k,
          views: tt.views + ig.views,
          likes: tt.likes + ig.likes,
          comments: tt.comments + ig.comments,
          shares: tt.shares,
          saves: tt.saves,
        };
      });
      // Platform-separated series for this campaign (for consistent UI legends)
      const series_tiktok = keys.map(k => {
        const tt = ttMap.get(k) || { date:k, views:0, likes:0, comments:0, shares:0, saves:0 };
        return { date: k, views: tt.views, likes: tt.likes, comments: tt.comments, shares: tt.shares, saves: tt.saves };
      });
      const series_instagram = keys.map(k => {
        const ig = igMap.get(k) || { views:0, likes:0, comments:0 };
        return { date: k, views: ig.views, likes: ig.likes, comments: ig.comments } as any;
      });

      groups.push({ id: camp.id, name: camp.name || camp.id, series, series_tiktok, series_instagram });
      for (const s of series) {
        const cur = totalMap.get(s.date) || { views:0, likes:0, comments:0, shares:0, saves:0 };
        cur.views += s.views; cur.likes += s.likes; cur.comments += s.comments; cur.shares += s.shares; cur.saves += s.saves;
        totalMap.set(s.date, cur);
      }
      // accumulate platform-separated totals
      for (const k of keys) {
        const tt = ttMap.get(k) || { date:k, views:0, likes:0, comments:0, shares:0, saves:0 };
        const ig = igMap.get(k) || { views:0, likes:0, comments:0 };
        const ttCur = totalTTMap.get(k) || { views:0, likes:0, comments:0, shares:0, saves:0 };
        ttCur.views += tt.views; ttCur.likes += tt.likes; ttCur.comments += tt.comments; ttCur.shares += tt.shares; ttCur.saves += tt.saves;
        totalTTMap.set(k, ttCur);
        const igCur = totalIGMap.get(k) || { views:0, likes:0, comments:0 };
        igCur.views += ig.views; igCur.likes += ig.likes; igCur.comments += ig.comments;
        totalIGMap.set(k, igCur);
      }
    }

    // Build total series with zero-fill
    const totalFilled = keys.map(k => {
      const v = totalMap.get(k) || { views:0, likes:0, comments:0, shares:0, saves:0 };
      return { date: k, ...v };
    });
    const totalTT = keys.map(k => {
      const v = totalTTMap.get(k) || { views:0, likes:0, comments:0, shares:0, saves:0 };
      return { date: k, ...v };
    });
    const totalIG = keys.map(k => {
      const v = totalIGMap.get(k) || { views:0, likes:0, comments:0 };
      return { date: k, views: v.views, likes: v.likes, comments: v.comments, shares: 0, saves: 0 };
    });

    // Totals summary computed from series for consistency with chart
    const totals = totalFilled.reduce((acc:any, s:any)=>({
      views: acc.views + (s.views||0),
      likes: acc.likes + (s.likes||0),
      comments: acc.comments + (s.comments||0),
      shares: acc.shares + (s.shares||0),
      saves: acc.saves + (s.saves||0),
    }), { views:0, likes:0, comments:0, shares:0, saves:0 });

    return NextResponse.json({ interval, start: startISO, end: endISO, groups, total: totalFilled, total_tiktok: totalTT, total_instagram: totalIG, totals });
  } catch (e:any) {
    // Tambahkan stack trace ke response agar error detail bisa dilihat
    return NextResponse.json({ error: e.message, stack: e.stack }, { status: 500 });
  }
}
