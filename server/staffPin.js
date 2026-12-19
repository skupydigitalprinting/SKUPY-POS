import { createHmac, randomUUID } from 'node:crypto'
import { sessionBinding } from '../src/lib/sessionBinding.js'
import { validStaffPin } from '../src/utils/passwordRules.js'

// This is the shared onboarding value, never a substitute for Auth verification.
const temporaryPin = '123456'

// Call only after Auth has verified this password and matched the mapped ID.
export async function checkStaffLogin(admin, token, expectedId, password) {
  const actor = sessionBinding(token)
  if (!actor || actor.authUserId !== expectedId) return null
  const { data, error } = await admin.rpc('pos_staff_login', {
    p_actor: expectedId, p_session: actor.authSessionId, p_default: password === temporaryPin,
  })
  if (error) throw new Error('Login verification unavailable')
  if (data === 'privileged') return { actor, state:data }
  const expected = password === temporaryPin ? 'pin_required' : 'staff'
  return data === expected ? { actor, state:data } : null
}

export async function replaceTemporaryPin(admin, proof, pin, secret) {
  if (proof?.state !== 'pin_required' || !validStaffPin(pin) || pin === temporaryPin)
    throw new Error('Invalid PIN change')
  const { authUserId, authSessionId } = proof.actor
  const operation = randomUUID()
  const args = { p_actor:authUserId, p_session:authSessionId, p_operation:operation }
  const fingerprint = createHmac('sha256',secret).update(JSON.stringify(['self_password',authUserId,pin])).digest('hex')
  // Reuse the one-shot self-password operation. Concurrent proofs and all
  // pre-change sessions lose access before the Auth update can be dispatched.
  const started = await admin.rpc('pos_self_password_begin',{...args,p_fingerprint:fingerprint})
  if (started.error || started.data?.operationId !== operation ||
    started.data.state !== 'auth_started' || started.data.dispatch !== true) throw new Error('PIN change unavailable')
  const result = await admin.auth.admin.updateUserById(authUserId,{password:pin})
  if (result.error || result.data?.user?.id !== authUserId) throw new Error('PIN change not confirmed')
  const finished = await admin.rpc('pos_self_password_finish',args)
  if (finished.error || finished.data?.operationId !== operation || finished.data.state !== 'finished' ||
    finished.data.reauthenticationRequired !== true) throw new Error('PIN change not confirmed')
  return {pinChanged:true}
}
