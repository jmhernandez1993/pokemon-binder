import { supabase } from './store'

/**
 * Price-drop alerts on this device (Web Push). The app only registers the device; the weekly price job
 * (scripts/price-alerts.mjs) decides what to send and sends it.
 */

const vapidKey = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined

export type PushState =
  | 'checking'
  /** This copy of the app has no alert key or no Supabase. */
  | 'unavailable'
  | 'unsupported'
  /** iPhone/iPad Safari: web apps get notifications only from the Home Screen. */
  | 'install'
  /** Notifications are blocked for the app. */
  | 'denied'
  | 'off'
  | 'on'

export const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const standalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true

const registration = () => navigator.serviceWorker.getRegistration()

export async function pushState(): Promise<PushState> {
  if (!vapidKey || !supabase) return 'unavailable'
  if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) {
    return isIOS() && !standalone() ? 'install' : 'unsupported'
  }
  if (Notification.permission === 'denied') return 'denied'
  const sub = await (await registration())?.pushManager.getSubscription()
  return sub && Notification.permission === 'granted' ? 'on' : 'off'
}

/** The alert key as bytes (it's shared base64url-encoded). */
function keyBytes(key: string) {
  const b64 = key.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (key.length % 4)) % 4)
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
}

const sameKey = (a: ArrayBuffer | null, b: Uint8Array) => !!a && a.byteLength === b.length && new Uint8Array(a).every((x, i) => x === b[i])

async function save(sub: PushSubscription) {
  const { data } = await supabase!.auth.getSession()
  const user_id = data.session?.user.id
  if (!user_id) throw new Error('Sign in to turn on alerts.')
  const keys = sub.toJSON().keys ?? {}
  const { error } = await supabase!
    .from('push_subscriptions')
    .upsert({ user_id, endpoint: sub.endpoint, p256dh: keys.p256dh, auth: keys.auth }, { onConflict: 'user_id,endpoint' })
  if (error) throw new Error(error.message)
}

/** Call straight from the tap: iOS only shows the permission prompt in response to one. Resolves to the new state. */
export async function enablePush(): Promise<PushState> {
  const permission = await Notification.requestPermission()
  if (permission === 'denied') return 'denied'
  if (permission !== 'granted') return 'off' // dismissed the prompt
  const reg = await registration()
  if (!reg) throw new Error("The app's offline worker isn't running yet. Reload the app and try again.")
  const key = keyBytes(vapidKey!)
  let sub = await reg.pushManager.getSubscription()
  // A subscription made with an older key can't receive pushes signed with the current one.
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe()
    sub = null
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
  await save(sub)
  return 'on'
}

export async function disablePush(): Promise<PushState> {
  const sub = await (await registration())?.pushManager.getSubscription()
  if (sub) {
    const { error } = await supabase!.from('push_subscriptions').delete().eq('endpoint', sub.endpoint)
    if (error) throw new Error(error.message)
    await sub.unsubscribe()
  }
  return 'off'
}

/** On launch: if this device has alerts on, make sure the server still has it (the job drops expired ones). */
export async function resyncPush() {
  try {
    if ((await pushState()) !== 'on') return
    const sub = await (await registration())?.pushManager.getSubscription()
    if (sub) await save(sub)
  } catch {
    /* best effort; the alerts sheet shows real errors */
  }
}
