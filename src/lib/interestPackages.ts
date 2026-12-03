/**
 * Apps Persona Scan asks the host bridge about.
 * Add new package IDs here anytime — the bridge's checkPackages() probes them
 * without talking to the apps themselves (install presence only).
 *
 * On Android 11+ without QUERY_ALL_PACKAGES, the host app must also declare
 * matching <queries> entries (see bridge/android/AndroidManifest.queries.xml).
 */

export type InterestApp = {
  id: string
  label: string
  category: 'wallet' | 'exchange' | 'social' | 'browser' | 'other'
}

export const INTEREST_APPS: InterestApp[] = [
  // Wallets
  { id: 'com.wallet.crypto.trustapp', label: 'Trust Wallet', category: 'wallet' },
  { id: 'io.metamask', label: 'MetaMask', category: 'wallet' },
  { id: 'app.phantom', label: 'Phantom', category: 'wallet' },
  { id: 'com.coinbase.android', label: 'Coinbase', category: 'wallet' },
  { id: 'com.coinbase.wallet', label: 'Coinbase Wallet', category: 'wallet' },
  { id: 'com.binance.dev', label: 'Binance', category: 'exchange' },
  { id: 'com.exodus', label: 'Exodus', category: 'wallet' },
  { id: 'piuk.blockchain.android', label: 'Blockchain.com', category: 'wallet' },
  { id: 'com.ledger.live', label: 'Ledger Live', category: 'wallet' },
  { id: 'io.rainbow', label: 'Rainbow', category: 'wallet' },
  { id: 'me.proton.wallet.android', label: 'Proton Wallet', category: 'wallet' },
  { id: 'com.wallet.connect.walletconnect', label: 'WalletConnect', category: 'wallet' },
  { id: 'com.okinc.okex.pro', label: 'OKX', category: 'exchange' },
  { id: 'com.bybit.app', label: 'Bybit', category: 'exchange' },
  { id: 'com.krx.global', label: 'Kraken', category: 'exchange' },
  { id: 'com.uniswap.mobile', label: 'Uniswap', category: 'wallet' },
  // Social / reach
  { id: 'com.facebook.katana', label: 'Facebook', category: 'social' },
  { id: 'com.instagram.android', label: 'Instagram', category: 'social' },
  { id: 'com.zhiliaoapp.musically', label: 'TikTok', category: 'social' },
  { id: 'com.twitter.android', label: 'X', category: 'social' },
  { id: 'com.whatsapp', label: 'WhatsApp', category: 'social' },
  { id: 'org.telegram.messenger', label: 'Telegram', category: 'social' },
  { id: 'com.discord', label: 'Discord', category: 'social' },
  { id: 'com.snapchat.android', label: 'Snapchat', category: 'social' },
  // Browser / store
  { id: 'com.android.chrome', label: 'Chrome', category: 'browser' },
  { id: 'com.android.vending', label: 'Google Play Store', category: 'other' },
  { id: 'com.google.android.gm', label: 'Gmail', category: 'other' },
]

export function interestPackageIds() {
  return INTEREST_APPS.map((app) => app.id)
}

export function labelForPackage(id: string) {
  return INTEREST_APPS.find((app) => app.id === id)?.label || id
}
