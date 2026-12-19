import { createClient } from '@supabase/supabase-js'
import { previewAuthConfig } from '../server/previewAuthConfig.js'
import { createPushHandler } from '../server/productionPush.js'

const config = previewAuthConfig(process.env)
const client = config && createClient(config.url, config.serviceKey, {
  auth:{ persistSession:false, autoRefreshToken:false, detectSessionInUrl:false },
})
export default createPushHandler(async (name, args = {}) => {
  if (!client) throw new Error('Push unavailable')
  const {data,error} = await client.rpc(name,args)
  if (error) throw error
  return data
})
