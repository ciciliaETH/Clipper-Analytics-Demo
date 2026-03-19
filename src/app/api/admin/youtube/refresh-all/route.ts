import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createClient as createSSR } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function adminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const offset = Number(body.offset || 0);
    const limit = Number(body.limit || 5); // Conservative limit for YouTube search quota
    const autoContinue = body.auto_continue || false;

    // Get origin for internal fetch
    const proto = req.headers.get('x-forwarded-proto') || 'http';
    const host = req.headers.get('host') || 'localhost:3000';
    const origin = `${proto}://${host}`;

    const supa = adminClient();

    // 1. Get unique channels from all sources
    const [userChannels, campaignChannels] = await Promise.all([
      supa.from('user_youtube_channels').select('youtube_channel_id').not('youtube_channel_id', 'is', null),
      supa.from('campaign_youtube_participants').select('youtube_channel_id').not('youtube_channel_id', 'is', null),
    ]);

    // Merge and deduplicate
    const allChannels = Array.from(new Set([
      ...((userChannels.data || []).map((r: any) => String(r.youtube_channel_id).trim()).filter(Boolean)),
      ...((campaignChannels.data || []).map((r: any) => String(r.youtube_channel_id).trim()).filter(Boolean)),
    ])).sort();

    // Paginate
    const channels = allChannels.slice(offset, offset + limit);
    const count = allChannels.length;
    
    const results: any[] = [];
    let successCount = 0;
    let totalViews = 0;
    let totalLikes = 0;
    let totalComments = 0;
    let totalVideos = 0;

    for (const channelId of channels) {
      const start = Date.now();
      try {
        const ytController = new AbortController();
        const ytTimer = setTimeout(() => ytController.abort(), 45000); // 45s timeout per channel
        const res = await fetch(`${origin}/api/fetch-youtube/${encodeURIComponent(channelId)}`, {
           method: 'GET',
           signal: ytController.signal
        });
        clearTimeout(ytTimer);
        const json = await res.json();
        const duration = Date.now() - start;

        if (res.ok) {
          successCount++;
          const videosProcessed = json.processed || 0;
          totalVideos += videosProcessed;

          // Aggregate metrics from DB for this channel (match by channel_id OR id for quick-add users)
          const { data: posts } = await supa
            .from('youtube_posts_daily')
            .select('views, likes, comments')
            .or(`channel_id.eq.${channelId},id.eq.${channelId}`);

          let chViews = 0, chLikes = 0, chComments = 0;
          for (const p of posts || []) {
            chViews += Number(p.views) || 0;
            chLikes += Number(p.likes) || 0;
            chComments += Number(p.comments) || 0;
          }
          totalViews += chViews;
          totalLikes += chLikes;
          totalComments += chComments;

          results.push({
            channelId,
            success: true,
            videos: videosProcessed,
            views: chViews,
            likes: chLikes,
            comments: chComments,
            duration_ms: duration,
          });
        } else {
          results.push({ channelId, success: false, error: json.error || 'Failed', duration_ms: duration });
        }
      } catch (e: any) {
        const errMsg = e.name === 'AbortError' ? 'Timeout (45s)' : (e.message || 'Unknown error');
        results.push({ channelId, success: false, error: errMsg, duration_ms: Date.now() - start });
      }
    }

    const nextOffset = offset + channels.length;
    const remaining = count - nextOffset;

    return NextResponse.json({
      success: successCount,
      failed: channels.length - successCount,
      total_processed: nextOffset,
      total_channels: count,
      processed_channels: channels,
      results,
      totals: {
        views: totalViews,
        likes: totalLikes,
        comments: totalComments,
        videos: totalVideos,
      },
      next_offset: nextOffset,
      remaining: Math.max(0, remaining),
      message: `Batch ${offset} - ${nextOffset} done.`
    });

  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
