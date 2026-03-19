import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

// Paginated fetch: bypasses Supabase/PostgREST max-rows server limit
const PAGE_SIZE = 10000;
async function fetchAllPages(queryFn: () => any): Promise<any[]> {
  const all: any[] = [];
  let offset = 0;
  while (true) {
    const { data, error } = await queryFn().range(offset, offset + PAGE_SIZE - 1);
    if (error) { console.error('[PAGINATE] error:', error.message); break; }
    if (!data || data.length === 0) break;
    all.push(...data);
    if (data.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  return all;
}

function adminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

// Build date keys - simple Monday-aligned weeks (no cutoff logic)
function buildKeys(interval: 'daily'|'weekly'|'monthly', s: string, e: string): string[] {
  const keys: string[] = [];
  const ds = new Date(s+'T00:00:00Z');
  const de = new Date(e+'T00:00:00Z');
  if (interval === 'daily') {
    for (let d=new Date(ds); d<=de; d.setUTCDate(d.getUTCDate()+1)) keys.push(d.toISOString().slice(0,10));
  } else if (interval === 'weekly') {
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
}

export async function GET(req: Request) {
  try {
    const supa = adminClient();
    const url = new URL(req.url);
    // Default start: 90 days ago
    const defaultStart = (() => { const d = new Date(); d.setUTCDate(d.getUTCDate() - 90); return d.toISOString().slice(0,10); })();
    const startISO = String(url.searchParams.get('start') || defaultStart);
    const endISO = String(url.searchParams.get('end') || new Date().toISOString().slice(0,10));
    const interval = (String(url.searchParams.get('interval')||'weekly').toLowerCase()) as 'daily'|'weekly'|'monthly';

    const keys = buildKeys(interval, startISO, endISO);

    // Helper to bucket date to weekly or daily key (simple Monday-aligned)
    function keyFor(dStr:string): string {
      if (interval==='daily') return dStr;
      if (interval==='monthly') {
        const d=new Date(dStr+'T00:00:00Z'); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString().slice(0,10);
      }
      // Weekly: Monday-aligned
      const d=new Date(dStr+'T00:00:00Z');
      const day=d.getUTCDay(); const monday=new Date(d); monday.setUTCDate(d.getUTCDate()-((day+6)%7)); return monday.toISOString().slice(0,10);
    }

    // 1) Build alias sets for employees (karyawan) + per-user handle maps for group resolution
    const handlesTT = new Set<string>();
    const handlesIG = new Set<string>();
    const handlesYT = new Set<string>();
    // Per-user handle maps (for per-group fallback resolution)
    const perUserTT = new Map<string, string[]>();
    const perUserIG = new Map<string, string[]>();
    const perUserYT = new Map<string, string[]>();
    let allEmpIds: string[] = [];

    try {
      const { data: empUsers } = await supa
        .from('users')
        .select('id, tiktok_username, instagram_username')
        .eq('role','karyawan');

      allEmpIds = (empUsers||[]).map((u:any)=> String((u as any).id));

      // Collect main usernames + build per-user maps
      for (const u of empUsers||[]) {
        const uid = String((u as any).id);
        const tt = String((u as any).tiktok_username||'').trim().replace(/^@+/,'').toLowerCase();
        if (tt) { handlesTT.add(tt); const arr = perUserTT.get(uid) || []; arr.push(tt); perUserTT.set(uid, arr); }
        const ig = String((u as any).instagram_username||'').trim().replace(/^@+/,'').toLowerCase();
        if (ig) { handlesIG.add(ig); const arr = perUserIG.get(uid) || []; arr.push(ig); perUserIG.set(uid, arr); }
      }

      if (allEmpIds.length) {
        const { data: exT } = await supa.from('user_tiktok_usernames').select('tiktok_username, user_id').in('user_id', allEmpIds);
        for (const r of exT||[]) {
          const u = String((r as any).tiktok_username||'').trim().replace(/^@+/,'').toLowerCase();
          if (u) { handlesTT.add(u); const uid = String((r as any).user_id); const arr = perUserTT.get(uid) || []; arr.push(u); perUserTT.set(uid, arr); }
        }

        const { data: exI } = await supa.from('user_instagram_usernames').select('instagram_username, user_id').in('user_id', allEmpIds);
        for (const r of exI||[]) {
          const u = String((r as any).instagram_username||'').trim().replace(/^@+/,'').toLowerCase();
          if (u) { handlesIG.add(u); const uid = String((r as any).user_id); const arr = perUserIG.get(uid) || []; arr.push(u); perUserIG.set(uid, arr); }
        }

        // Fetch YouTube Channels from user_youtube_channels
        const { data: exY } = await supa.from('user_youtube_channels').select('youtube_channel_id, user_id').in('user_id', allEmpIds);
        for (const r of exY||[]) {
          const cid = String((r as any).youtube_channel_id||'').trim();
          if (cid) { handlesYT.add(cid); const uid = String((r as any).user_id); const arr = perUserYT.get(uid) || []; arr.push(cid); perUserYT.set(uid, arr); }
        }

        // Fallback: users.youtube_channel_id
        try {
          const { data: ytProfiles } = await supa.from('users').select('id, youtube_channel_id').in('id', allEmpIds);
          for (const r of ytProfiles||[]) {
            const cid = String((r as any).youtube_channel_id||'').trim();
            if (cid) { handlesYT.add(cid); const uid = String((r as any).id); const arr = perUserYT.get(uid) || []; arr.push(cid); perUserYT.set(uid, arr); }
          }
        } catch {}
      }
    } catch {}

    // Also collect YouTube channels from campaign-level and employee-level assignments
    try {
      const { data: campYT } = await supa.from('campaign_youtube_participants').select('youtube_channel_id');
      for (const r of campYT||[]) { const cid = String((r as any).youtube_channel_id||'').trim(); if (cid) handlesYT.add(cid); }
    } catch {}
    try {
      const { data: empYT } = await supa.from('employee_youtube_participants').select('youtube_channel_id');
      for (const r of empYT||[]) { const cid = String((r as any).youtube_channel_id||'').trim(); if (cid) handlesYT.add(cid); }
    } catch {}

    // === PER-GROUP HANDLE RESOLUTION ===
    // Maps: handle -> set of campaign IDs (same resolution chain as /api/groups/[id]/members)
    const handleToCampsTT = new Map<string, Set<string>>();
    const handleToCampsIG = new Map<string, Set<string>>();
    const handleToCampsYT = new Map<string, Set<string>>();
    const campaignNames = new Map<string, string>();
    try {
      const { data: allCampaigns } = await supa.from('campaigns').select('id, name');
      for (const c of allCampaigns || []) campaignNames.set(c.id, c.name || c.id);
      const campaignIds = Array.from(campaignNames.keys());

      if (campaignIds.length > 0) {
        // Employee-campaign membership
        const { data: empGroups } = await supa.from('employee_groups').select('campaign_id, employee_id').in('campaign_id', campaignIds);

        // Employee-level assignments per campaign (same tables as members API)
        const { data: empPartTT } = await supa.from('employee_participants').select('campaign_id, employee_id, tiktok_username').in('campaign_id', campaignIds);
        let empPartIG: any[] = [];
        try { const { data } = await supa.from('employee_instagram_participants').select('campaign_id, employee_id, instagram_username').in('campaign_id', campaignIds); empPartIG = data || []; } catch {}
        let empPartYT: any[] = [];
        try { const { data } = await supa.from('employee_youtube_participants').select('campaign_id, employee_id, youtube_channel_id').in('campaign_id', campaignIds); empPartYT = data || []; } catch {}

        // Campaign-level participants (fallback, same as members API)
        const { data: campPartTT } = await supa.from('campaign_participants').select('campaign_id, tiktok_username').in('campaign_id', campaignIds);
        let campPartIG: any[] = [];
        try { const { data } = await supa.from('campaign_instagram_participants').select('campaign_id, instagram_username').in('campaign_id', campaignIds); campPartIG = data || []; } catch {}
        let campPartYT: any[] = [];
        try { const { data } = await supa.from('campaign_youtube_participants').select('campaign_id, youtube_channel_id').in('campaign_id', campaignIds); campPartYT = data || []; } catch {}

        // Resolve handles per employee per campaign (matching members API resolution chain)
        for (const cId of campaignIds) {
          const empIdsInCamp = (empGroups || []).filter(eg => eg.campaign_id === cId).map(eg => eg.employee_id);
          // Pre-filter campaign-level data for this campaign
          const cEmpTT = (empPartTT || []).filter(r => r.campaign_id === cId);
          const cCampTT = (campPartTT || []).filter(r => r.campaign_id === cId).map(r => String(r.tiktok_username||'').replace(/^@+/,'').toLowerCase()).filter(Boolean);
          const cEmpIG = empPartIG.filter(r => r.campaign_id === cId);
          const cCampIG = campPartIG.filter(r => r.campaign_id === cId).map(r => String((r as any).instagram_username||'').replace(/^@+/,'').toLowerCase()).filter(Boolean);
          const cEmpYT = empPartYT.filter(r => r.campaign_id === cId);
          const cCampYT = campPartYT.filter(r => r.campaign_id === cId).map(r => String((r as any).youtube_channel_id||'').trim()).filter(Boolean);

          for (const empId of empIdsInCamp) {
            // TikTok: employee_participants + employee's own profile handles (ADDITIVE, no campaign fallback)
            const ttHandles = Array.from(new Set([
              ...cEmpTT.filter(r => r.employee_id === empId).map(r => String(r.tiktok_username||'').replace(/^@+/,'').toLowerCase()).filter(Boolean),
              ...(perUserTT.get(empId) || []),
            ]));
            for (const h of ttHandles) {
              const set = handleToCampsTT.get(h) || new Set(); set.add(cId); handleToCampsTT.set(h, set);
            }

            // Instagram: employee_instagram_participants + employee's own profile handles (ADDITIVE, no campaign fallback)
            const igHandles = Array.from(new Set([
              ...cEmpIG.filter(r => (r as any).employee_id === empId).map(r => String((r as any).instagram_username||'').replace(/^@+/,'').toLowerCase()).filter(Boolean),
              ...(perUserIG.get(empId) || []),
            ]));
            for (const h of igHandles) {
              const set = handleToCampsIG.get(h) || new Set(); set.add(cId); handleToCampsIG.set(h, set);
            }

            // YouTube: employee_youtube_participants + employee's own profile channels (ADDITIVE, no campaign fallback)
            const ytChannels = Array.from(new Set([
              ...cEmpYT.filter(r => (r as any).employee_id === empId).map(r => String((r as any).youtube_channel_id||'').trim()).filter(Boolean),
              ...(perUserYT.get(empId) || []),
            ]));
            for (const ch of ytChannels) {
              const set = handleToCampsYT.get(ch) || new Set(); set.add(cId); handleToCampsYT.set(ch, set);
            }
          }
        }

        // Also add campaign-level participants to both handle sets AND campaign mapping
        for (const r of campPartTT || []) {
          const u = String(r.tiktok_username || '').replace(/^@+/, '').toLowerCase();
          if (u) {
            handlesTT.add(u);
            const cId = String(r.campaign_id);
            const set = handleToCampsTT.get(u) || new Set(); set.add(cId); handleToCampsTT.set(u, set);
          }
        }
        for (const r of campPartIG) {
          const u = String((r as any).instagram_username || '').replace(/^@+/, '').toLowerCase();
          if (u) {
            handlesIG.add(u);
            const cId = String((r as any).campaign_id);
            const set = handleToCampsIG.get(u) || new Set(); set.add(cId); handleToCampsIG.set(u, set);
          }
        }
        for (const r of campPartYT) {
          const cid = String((r as any).youtube_channel_id || '').trim();
          if (cid) {
            handlesYT.add(cid);
            const cId = String((r as any).campaign_id);
            const set = handleToCampsYT.get(cid) || new Set(); set.add(cId); handleToCampsYT.set(cid, set);
          }
        }
      }
    } catch (e) {
      console.warn('[SERIES] Failed to build per-group handles:', e);
    }

    // Also include analytics_tracked_accounts (Quick Add without campaign/group)
    try {
      const { data: tracked } = await supa.from('analytics_tracked_accounts').select('platform, username');
      for (const r of tracked || []) {
        const u = String((r as any).username || '').trim().replace(/^@+/, '').toLowerCase();
        if (!u) continue;
        if ((r as any).platform === 'tiktok') handlesTT.add(u);
        else if ((r as any).platform === 'instagram') handlesIG.add(u);
      }
    } catch {}

    // Also include group_participants (TikTok usernames in groups)
    try {
      const { data: gp } = await supa.from('group_participants').select('tiktok_username');
      for (const r of gp || []) {
        const u = String((r as any).tiktok_username || '').trim().replace(/^@+/, '').toLowerCase();
        if (u) handlesTT.add(u);
      }
    } catch {}

    // 2) Query posts tables for the FULL date range (no historical split)
    const rtMapTT = new Map<string,{views:number;likes:number;comments:number;shares:number;saves:number}>();
    const rtMapIG = new Map<string,{views:number;likes:number;comments:number}>();
    const rtMapYT = new Map<string,{views:number;likes:number;comments:number}>();
    // Per-group realtime maps: campaignId -> dateKey -> metrics
    const groupRtTT = new Map<string, Map<string, {views:number;likes:number;comments:number;shares:number;saves:number}>>();
    const groupRtIG = new Map<string, Map<string, {views:number;likes:number;comments:number}>>();
    const groupRtYT = new Map<string, Map<string, {views:number;likes:number;comments:number}>>();
    // Per-username realtime maps: username -> dateKey -> metrics (for individual lines)
    const perUserRtTT = new Map<string, Map<string, {views:number;likes:number;comments:number;shares:number;saves:number}>>();
    const perUserRtIG = new Map<string, Map<string, {views:number;likes:number;comments:number}>>();
    const perUserRtYT = new Map<string, Map<string, {views:number;likes:number;comments:number}>>();

    // Fetch ALL data from startISO to TODAY (not endISO) for stable weekly bucketing
    const todayISO = new Date().toISOString().slice(0,10);
    const fetchEndISO = todayISO > endISO ? todayISO : endISO;

    if (handlesTT.size) {
      const rows = await fetchAllPages(
        () => supa
          .from('tiktok_posts_daily')
          .select('video_id, username, taken_at, play_count, digg_count, comment_count, share_count, save_count')
          .in('username', Array.from(handlesTT))
          .gte('taken_at', startISO+'T00:00:00Z')
          .lte('taken_at', fetchEndISO+'T23:59:59Z')
          .order('video_id', { ascending: true })
      );
      // Deduplicate by video_id (PK, defensive)
      const seenTT = new Map<string, any>();
      for (const r of rows) {
        const vid = String((r as any).video_id || '');
        if (vid && !seenTT.has(vid)) seenTT.set(vid, r);
      }
      for (const r of seenTT.values()) {
        const k = keyFor(String((r as any).taken_at).slice(0,10));
        // Skip if bucket falls outside the requested key range
        if (k > endISO) continue;
        const v = Number((r as any).play_count)||0;
        const l = Number((r as any).digg_count)||0;
        const c = Number((r as any).comment_count)||0;
        const s = Number((r as any).share_count)||0;
        const sv = Number((r as any).save_count)||0;
        // Global aggregation
        const cur = rtMapTT.get(k) || { views:0, likes:0, comments:0, shares:0, saves:0 };
        cur.views += v; cur.likes += l; cur.comments += c; cur.shares += s; cur.saves += sv;
        rtMapTT.set(k, cur);
        // Per-group aggregation (campaign)
        const uname = String((r as any).username||'').toLowerCase();
        const camps = handleToCampsTT.get(uname);
        if (camps) {
          for (const cId of camps) {
            const cMap = groupRtTT.get(cId) || new Map();
            const cur2 = cMap.get(k) || { views:0, likes:0, comments:0, shares:0, saves:0 };
            cur2.views += v; cur2.likes += l; cur2.comments += c; cur2.shares += s; cur2.saves += sv;
            cMap.set(k, cur2); groupRtTT.set(cId, cMap);
          }
        }
        // Per-username aggregation (always, for individual lines)
        {
          const uMap = perUserRtTT.get(uname) || new Map();
          const cur3 = uMap.get(k) || { views:0, likes:0, comments:0, shares:0, saves:0 };
          cur3.views += v; cur3.likes += l; cur3.comments += c; cur3.shares += s; cur3.saves += sv;
          uMap.set(k, cur3); perUserRtTT.set(uname, uMap);
        }
      }
    }
    if (handlesIG.size) {
      const rows = await fetchAllPages(
        () => supa
          .from('instagram_posts_daily')
          .select('id, code, username, taken_at, play_count, like_count, comment_count')
          .in('username', Array.from(handlesIG))
          .gte('taken_at', startISO+'T00:00:00Z')
          .lte('taken_at', fetchEndISO+'T23:59:59Z')
          .order('id', { ascending: true })
      );
      // Deduplicate by id/code
      const seenIG = new Map<string, any>();
      for (const r of rows) {
        const vid = String((r as any).id || (r as any).code || '');
        if (vid && !seenIG.has(vid)) seenIG.set(vid, r);
      }
      for (const r of seenIG.values()) {
        const k = keyFor(String((r as any).taken_at).slice(0,10));
        if (k > endISO) continue;
        const v = Number((r as any).play_count)||0;
        const l = Number((r as any).like_count)||0;
        const c = Number((r as any).comment_count)||0;
        // Global aggregation
        const cur = rtMapIG.get(k) || { views:0, likes:0, comments:0 };
        cur.views += v; cur.likes += l; cur.comments += c;
        rtMapIG.set(k, cur);
        // Per-group aggregation (campaign)
        const uname = String((r as any).username||'').toLowerCase();
        const camps = handleToCampsIG.get(uname);
        if (camps) {
          for (const cId of camps) {
            const cMap = groupRtIG.get(cId) || new Map();
            const cur2 = cMap.get(k) || { views:0, likes:0, comments:0 };
            cur2.views += v; cur2.likes += l; cur2.comments += c;
            cMap.set(k, cur2); groupRtIG.set(cId, cMap);
          }
        }
        // Per-username aggregation
        {
          const uMap = perUserRtIG.get(uname) || new Map();
          const cur3 = uMap.get(k) || { views:0, likes:0, comments:0 };
          cur3.views += v; cur3.likes += l; cur3.comments += c;
          uMap.set(k, cur3); perUserRtIG.set(uname, uMap);
        }
      }
    }
    if (handlesYT.size) {
      const rows = await fetchAllPages(
        () => supa
          .from('youtube_posts_daily')
          .select('video_id, channel_id, post_date, views, likes, comments')
          .in('channel_id', Array.from(handlesYT))
          .gte('post_date', startISO)
          .lte('post_date', fetchEndISO)
          .order('video_id', { ascending: true })
      );
      // Deduplicate by video_id - keep EARLIEST post_date per video
      const seenYT = new Map<string, any>();
      for (const r of rows||[]) {
        const vid = String((r as any).video_id || '');
        if (!vid) continue;
        const existing = seenYT.get(vid);
        if (!existing) {
          seenYT.set(vid, r);
        } else {
          const existDate = String((existing as any).post_date||'').slice(0,10);
          const newDate = String((r as any).post_date||'').slice(0,10);
          if (newDate < existDate) {
            seenYT.set(vid, r);
          } else if (newDate === existDate && (Number((r as any).views)||0) > (Number((existing as any).views)||0)) {
            seenYT.set(vid, r);
          }
        }
      }
      for (const r of seenYT.values()) {
        const k = keyFor(String((r as any).post_date).slice(0,10));
        if (k > endISO) continue;
        const v = Number((r as any).views)||0;
        const l = Number((r as any).likes)||0;
        const c = Number((r as any).comments)||0;
        // Global aggregation
        const cur = rtMapYT.get(k) || { views:0, likes:0, comments:0 };
        cur.views += v; cur.likes += l; cur.comments += c;
        rtMapYT.set(k, cur);
        // Per-group aggregation (campaign)
        const chId = String((r as any).channel_id||'').trim();
        const camps = handleToCampsYT.get(chId);
        if (camps) {
          for (const cId of camps) {
            const cMap = groupRtYT.get(cId) || new Map();
            const cur2 = cMap.get(k) || { views:0, likes:0, comments:0 };
            cur2.views += v; cur2.likes += l; cur2.comments += c;
            cMap.set(k, cur2); groupRtYT.set(cId, cMap);
          }
        }
        // Per-username aggregation
        {
          const uMap = perUserRtYT.get(chId) || new Map();
          const cur3 = uMap.get(k) || { views:0, likes:0, comments:0 };
          cur3.views += v; cur3.likes += l; cur3.comments += c;
          uMap.set(k, cur3); perUserRtYT.set(chId, uMap);
        }
      }
    }

    // 3) Build totals from posts data only (no historical merging)
    const total: any[] = []; const total_tiktok:any[]=[]; const total_instagram:any[]=[]; const total_youtube:any[]=[];
    for (const k of keys) {
      const date = k;
      const rtt = rtMapTT.get(k) || { views:0, likes:0, comments:0, shares:0, saves:0 };
      const rig = rtMapIG.get(k) || { views:0, likes:0, comments:0 };
      const ryt = rtMapYT.get(k) || { views:0, likes:0, comments:0 };

      total_tiktok.push({ date, ...rtt });
      total_instagram.push({ date, ...rig });
      total_youtube.push({ date, ...ryt });
      total.push({
        date,
        views: rtt.views + rig.views + ryt.views,
        likes: rtt.likes + rig.likes + ryt.likes,
        comments: rtt.comments + rig.comments + ryt.comments,
        shares: rtt.shares, // Only TikTok has shares
        saves: rtt.saves
      });
    }

    const totals = total.reduce((a:any,s:any)=>({ views:a.views+s.views, likes:a.likes+s.likes, comments:a.comments+s.comments, shares:a.shares+s.shares, saves:a.saves+s.saves }), { views:0, likes:0, comments:0, shares:0, saves:0 });

    // 4a) Build per-campaign series (campaign groups like "Example")
    const groups: any[] = [];
    for (const [cId, cName] of campaignNames.entries()) {
      const gTT = groupRtTT.get(cId) || new Map();
      const gIG = groupRtIG.get(cId) || new Map();
      const gYT = groupRtYT.get(cId) || new Map();

      const series: any[] = [];
      const series_tiktok: any[] = [];
      const series_instagram: any[] = [];
      const series_youtube: any[] = [];

      for (const k of keys) {
        const tt = gTT.get(k) || { views:0, likes:0, comments:0, shares:0, saves:0 };
        const ig = gIG.get(k) || { views:0, likes:0, comments:0 };
        const yt = gYT.get(k) || { views:0, likes:0, comments:0 };

        series_tiktok.push({ date: k, views: tt.views, likes: tt.likes, comments: tt.comments, shares: tt.shares, saves: tt.saves });
        series_instagram.push({ date: k, views: ig.views, likes: ig.likes, comments: ig.comments });
        series_youtube.push({ date: k, views: yt.views, likes: yt.likes, comments: yt.comments });
        series.push({
          date: k,
          views: tt.views + ig.views + yt.views,
          likes: tt.likes + ig.likes + yt.likes,
          comments: tt.comments + ig.comments + yt.comments,
          shares: tt.shares,
          saves: tt.saves
        });
      }

      const hasData = series.some(s => s.views > 0 || s.likes > 0 || s.comments > 0);
      if (hasData) {
        groups.push({ id: cId, name: cName, series, series_tiktok, series_instagram, series_youtube });
      }
    }

    // 4b) Build per-username series (each username = own line in chart)
    const allPerUsernames = new Set([...perUserRtTT.keys(), ...perUserRtIG.keys(), ...perUserRtYT.keys()]);

    for (const username of allPerUsernames) {
      const uTT = perUserRtTT.get(username) || new Map();
      const uIG = perUserRtIG.get(username) || new Map();
      const uYT = perUserRtYT.get(username) || new Map();

      const series: any[] = [];
      const series_tiktok: any[] = [];
      const series_instagram: any[] = [];
      const series_youtube: any[] = [];

      for (const k of keys) {
        const tt = uTT.get(k) || { views:0, likes:0, comments:0, shares:0, saves:0 };
        const ig = uIG.get(k) || { views:0, likes:0, comments:0 };
        const yt = uYT.get(k) || { views:0, likes:0, comments:0 };

        series_tiktok.push({ date: k, views: tt.views, likes: tt.likes, comments: tt.comments, shares: tt.shares, saves: tt.saves });
        series_instagram.push({ date: k, views: ig.views, likes: ig.likes, comments: ig.comments });
        series_youtube.push({ date: k, views: yt.views, likes: yt.likes, comments: yt.comments });
        series.push({
          date: k,
          views: tt.views + ig.views + yt.views,
          likes: tt.likes + ig.likes + yt.likes,
          comments: tt.comments + ig.comments + yt.comments,
          shares: tt.shares,
          saves: tt.saves
        });
      }

      // Only include usernames that have actual data
      const hasData = series.some(s => s.views > 0 || s.likes > 0 || s.comments > 0);
      if (hasData) {
        groups.push({ id: `user_${username}`, name: `@${username}`, series, series_tiktok, series_instagram, series_youtube });
      }
    }

    return NextResponse.json({ interval, start: startISO, end: endISO, total, total_tiktok, total_instagram, total_youtube, totals, groups });
  } catch (e:any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
