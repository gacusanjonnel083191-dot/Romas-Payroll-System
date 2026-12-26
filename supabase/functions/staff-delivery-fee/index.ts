import { createClient } from 'npm:@supabase/supabase-js@2.105.4'
import { readLimitedBody } from '../public-ordering/request-body.mjs'
import { staffDeliveryFee } from './quote.mjs'

Deno.serve(async request => {
  const origin = request.headers.get('origin')
  const allowed = (Deno.env.get('PUBLIC_ORDERING_ALLOWED_ORIGINS') || '').split(',').map(origin => origin.trim()).filter(Boolean)
  const headers = {
    'Access-Control-Allow-Origin':origin && allowed.includes(origin) ? origin : '',
    'Access-Control-Allow-Methods':'POST, OPTIONS',
    'Access-Control-Allow-Headers':'authorization, apikey, content-type',
    'Content-Type':'application/json',
    'Cache-Control':'no-store',
    Vary:'Origin',
  }
  const reply = (status:number,payload:object) => new Response(JSON.stringify(payload),{status,headers})
  if (origin && !allowed.includes(origin)) return reply(403,{ok:false,message:'Origin not allowed.'})
  if (request.method === 'OPTIONS') return new Response(null,{status:204,headers})
  if (request.method !== 'POST') return reply(405,{ok:false,message:'Method not allowed.'})
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1]
  if (!token) return reply(401,{ok:false,message:'Sign in to check a delivery fee.'})
  const url = Deno.env.get('SUPABASE_URL')
  const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !secret) return reply(503,{ok:false,message:'The delivery fee checker is temporarily unavailable.'})
  try {
    const admin = createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}})
    const {data:{user},error} = await admin.auth.getUser(token)
    if (!user || error || user.is_anonymous) return reply(401,{ok:false,message:'Sign in with a staff account.'})
    const raw = await readLimitedBody(request,2048)
    if (raw === null) return reply(413,{ok:false,message:'Request too large.'})
    let body
    try { body = JSON.parse(raw) } catch { return reply(400,{ok:false,message:'Invalid request.'}) }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(400,{ok:false,message:'Invalid request.'})
    const {status,payload} = await staffDeliveryFee({
      admin,authUserId:user.id,body,routeKey:Deno.env.get('OPENROUTESERVICE_API_KEY') || '',rateSecret:secret,
    })
    return reply(status,payload)
  } catch {
    return reply(503,{ok:false,message:'The delivery fee checker is temporarily unavailable.'})
  }
})
