import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createClient as createSSR } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

function adminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

async function ensureAdmin() {
  const supa = await createSSR();
  const { data: { user } } = await supa.auth.getUser();
  if (!user) return false;
  const { data } = await supa.from('users').select('role').eq('id', user.id).single();
  return data?.role === 'admin' || data?.role === 'super_admin';
}

export async function GET(req: Request) {
  try {
    const ok = await ensureAdmin();
    if (!ok) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const supa = adminClient();
    const url = new URL(req.url);
    // Default start: 90 days ago
    const defaultStart = (() => { const d = new Date(); d.setUTCDate(d.getUTCDate() - 90); return d.toISOString().slice(0,10); })();
    const startISO = String(url.searchParams.get('start') || defaultStart);
    const endISO = String(url.searchParams.get('end') || new Date().toISOString().slice(0,10));
    // Force weekly + postdate everywhere
    const interval = 'weekly';
    const mode = 'postdate';

    // Get accounts from existing tables
    const { data: ttRows } = await supa.from('user_tiktok_usernames').select('tiktok_username');
    const { data: igRows } = await supa.from('user_instagram_usernames').select('instagram_username');
    const { data: ytRows } = await supa.from('user_youtube_channels').select('youtube_channel_id');

    const accounts: { platform: string; username: string; label: string | null }[] = [];
    for (const r of ttRows || []) {
      if (r.tiktok_username) accounts.push({ platform: 'tiktok', username: String(r.tiktok_username).trim().toLowerCase(), label: null });
    }
    for (const r of igRows || []) {
      if (r.instagram_username) accounts.push({ platform: 'instagram', username: String(r.instagram_username).trim().toLowerCase(), label: null });
    }
    for (const r of ytRows || []) {
      if (r.youtube_channel_id) accounts.push({ platform: 'youtube', username: String(r.youtube_channel_id).trim(), label: null });
    }

    if (!accounts.length) return NextResponse.json({ accounts: [], series: [], start: startISO, end: endISO, interval, mode });

    const keys: string[] = [];
    const ds = new Date(startISO+'T00:00:00Z');
    const de = new Date(endISO+'T00:00:00Z');
    for (let d=new Date(ds); d<=de; d.setUTCDate(d.getUTCDate()+1)) keys.push(d.toISOString().slice(0,10));

    type Point = { date:string; views:number; likes:number; comments:number; shares?:number; saves?:number };
    const byAccount: Record<string, Point[]> = {};

    const fillZeros = ():Point[] => keys.map(k=>({ date:k, views:0, likes:0, comments:0, shares:0, saves:0 }));

    // Query posts_daily tables for the FULL date range (no historical split)
    const ttHandles = accounts.filter(a=>a.platform==='tiktok').map(a=>a.username);
    const igHandles = accounts.filter(a=>a.platform==='instagram').map(a=>a.username);
    const ytHandles = accounts.filter(a=>a.platform==='youtube').map(a=>a.username);

    // Query TikTok posts_daily
    if (ttHandles.length) {
      const { data: rows } = await supa
        .from('tiktok_posts_daily')
        .select('username, taken_at, play_count, digg_count, comment_count, share_count, save_count')
        .in('username', ttHandles)
        .gte('taken_at', startISO + 'T00:00:00Z')
        .lte('taken_at', endISO + 'T23:59:59Z');

      for (const a of accounts.filter(a=>a.platform==='tiktok')) {
        const key = `tiktok:${a.username}`;
        if (!byAccount[key]) byAccount[key] = fillZeros();
      }

      for (const r of rows||[]) {
        const u = String((r as any).username);
        const takenAt = new Date((r as any).taken_at);
        const k = takenAt.toISOString().slice(0,10);
        const key = `tiktok:${u}`;
        const arr = byAccount[key];
        if (!arr) continue;

        const keyIdx = keys.indexOf(k);
        if (keyIdx === -1) continue;

        arr[keyIdx].views += Number((r as any).play_count)||0;
        arr[keyIdx].likes += Number((r as any).digg_count)||0;
        arr[keyIdx].comments += Number((r as any).comment_count)||0;
        arr[keyIdx].shares = (arr[keyIdx].shares||0) + (Number((r as any).share_count)||0);
        arr[keyIdx].saves = (arr[keyIdx].saves||0) + (Number((r as any).save_count)||0);
      }
    }

    // Query Instagram posts_daily
    if (igHandles.length) {
      const { data: rows } = await supa
        .from('instagram_posts_daily')
        .select('username, taken_at, play_count, like_count, comment_count')
        .in('username', igHandles)
        .gte('taken_at', startISO + 'T00:00:00Z')
        .lte('taken_at', endISO + 'T23:59:59Z');

      for (const a of accounts.filter(a=>a.platform==='instagram')) {
        const key = `instagram:${a.username}`;
        if (!byAccount[key]) byAccount[key] = fillZeros();
      }

      for (const r of rows||[]) {
        const u = String((r as any).username);
        const takenAt = new Date((r as any).taken_at);
        const k = takenAt.toISOString().slice(0,10);
        const key = `instagram:${u}`;
        const arr = byAccount[key];
        if (!arr) continue;

        const keyIdx = keys.indexOf(k);
        if (keyIdx === -1) continue;

        arr[keyIdx].views += Number((r as any).play_count)||0;
        arr[keyIdx].likes += Number((r as any).like_count)||0;
        arr[keyIdx].comments += Number((r as any).comment_count)||0;
      }
    }

    // Query YouTube posts_daily
    if (ytHandles.length) {
      const { data: rows } = await supa
        .from('youtube_posts_daily')
        .select('channel_id, post_date, views, likes, comments')
        .in('channel_id', ytHandles)
        .gte('post_date', startISO)
        .lte('post_date', endISO);

      for (const a of accounts.filter(a=>a.platform==='youtube')) {
        const key = `youtube:${a.username}`;
        if (!byAccount[key]) byAccount[key] = fillZeros();
      }

      for (const r of rows||[]) {
        const channelId = String((r as any).channel_id);
        const postDate = new Date((r as any).post_date);
        const k = postDate.toISOString().slice(0,10);

        const key = `youtube:${channelId}`;
        const arr = byAccount[key];
        if (!arr) continue;

        const keyIdx = keys.indexOf(k);
        if (keyIdx === -1) continue;

        arr[keyIdx].views += Number((r as any).views)||0;
        arr[keyIdx].likes += Number((r as any).likes)||0;
        arr[keyIdx].comments += Number((r as any).comments)||0;
      }
    }

    // Group for response: one series per tracked account (platform+username)
    const series = Object.entries(byAccount).map(([key, arr])=> ({ key, series: arr }));

    return NextResponse.json({ start: startISO, end: endISO, interval, mode, series, accounts });
  } catch (e:any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
