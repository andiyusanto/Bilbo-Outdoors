// Shared bank/e-wallet code -> display name lookups for WuzzPay's VA/e-money
// channels - single source of truth for both the customer-facing payment
// picker (PaymentGatewayPanel) and the admin's read-only gateway info display
// (OrderDetailPanel), so a new bank/wallet only ever needs adding here.
//
// Bank codes are the standard numeric interbank codes, NOT the letter codes
// ("BCA"/"BRI"/...) shown on WuzzPay's own "Bank List" doc page
// (docs.wuzzpay.com/bank-list). Confirmed empirically against the sandbox
// (Stage 2 of the payment gateway plan): a letter code was rejected
// downstream by WuzzPay's provider (espay) with "Data tidak ditemukan = Bank
// Code", while the numeric code from their own /v1/va/static example
// (014 = BCA) succeeded. Their docs are internally inconsistent on this
// parameter; these are the values that actually work.
// Order matches the owner's preferred display sequence (2026-10-26), not
// alphabetical or code order. Per-bank enable/disable (e.g. BSI/Danamon
// having been temporarily off) is no longer a static flag here - it's
// admin-editable via Pengaturan > Metode Pembayaran (StoreSettings.
// paymentChannels.vaBanks) and enforced server-side in /charge; see
// PaymentGatewayPanel.tsx for how the client reads that settings state to
// grey out a bank in the picker.
export const BANK_OPTIONS = [
  { code: '002', name: 'Bank Rakyat Indonesia (BRI)' },
  { code: '008', name: 'Bank Mandiri' },
  { code: '014', name: 'Bank Central Asia (BCA)' },
  { code: '009', name: 'Bank Negara Indonesia (BNI)' },
  { code: '022', name: 'Bank CIMB Niaga' },
  { code: '013', name: 'Bank Permata' },
  { code: '451', name: 'Bank Syariah Indonesia (BSI)' },
  { code: '011', name: 'Bank Danamon' },
];

export const WALLET_OPTIONS = [
  { code: 'ovo', name: 'OVO' },
  { code: 'dana', name: 'DANA' },
  { code: 'gopay', name: 'GoPay' },
  { code: 'shopeepay', name: 'ShopeePay' },
];

// VA admin-fee ranges (owner-specified, 2026-10-29, reverting the brief
// 2026-10-27 switch to WuzzPay's exact flat rate card - the real per-
// transaction fee still isn't returned by WuzzPay's charge API, see
// PaymentGatewayPanel's own comment, and a range is what the owner wants
// shown again). BCA is pricier than every other bank, same split as
// before. Borne by the customer doing the transfer, applied by the bank/
// provider at their own end - NOT something Bilbo Outdoors charges or
// controls, so the "Jumlah Transfer"/"Total" amount shown in our own UI
// stays unchanged regardless; this is purely informational so the
// customer isn't surprised by their bank showing a slightly different
// total at inquiry time.
const VA_FEE_RANGE: Record<string, [number, number]> = {
  '002': [2500, 3500], // BRI
  '008': [2500, 3500], // Mandiri
  '014': [4000, 5000], // BCA
  '009': [2500, 3500], // BNI
  '022': [2500, 3500], // CIMB Niaga
  '013': [2500, 3500], // Permata
  '451': [2500, 3500], // BSI (temporarily disabled, see BANK_OPTIONS)
  '011': [2500, 3500], // Danamon (temporarily disabled, see BANK_OPTIONS)
};

export function getVaFeeLabel(bankCode: string | undefined): string | undefined {
  const range = bankCode ? VA_FEE_RANGE[bankCode] : undefined;
  if (!range) return undefined;
  const [min, max] = range;
  return `Rp ${min.toLocaleString('id-ID')} - Rp ${max.toLocaleString('id-ID')}`;
}

// QRIS admin fee is tiered by amount, not flat - updated to a 3-tier MDR
// reference (owner-provided, 2026-12-17, supersedes the old 2-tier WuzzPay
// 2026-10-27 rate card): free under Rp 10.000, Rp 500 flat from Rp 10.000 to
// Rp 100.000 inclusive, 0.7% of the amount above Rp 100.000. Returns a
// human-readable label, not a raw number, since the top tier is computed
// from the actual charge amount.
export function getQrisFeeLabel(amount: number): string {
  if (amount < 10000) return 'Gratis';
  if (amount <= 100000) return 'Rp 500';
  return `Rp ${Math.round(amount * 0.007).toLocaleString('id-ID')} (0,7%)`;
}

// E-wallet admin fee by provider, exact percentage of amount. ovo/dana/gopay
// are WuzzPay's own 2026-10-27 rate-card email. shopeepay's 3% is owner-set
// (2026-12-12), not a WuzzPay quote - their rate card never covered it (only
// the three wallets live in code at the time) and no exact figure has been
// confirmed since; this is a deliberate estimate, not a provider-sourced
// number like the other three. Channel itself is still disabled (see
// BANK_OPTIONS' emoney-equivalent gate in PaymentGatewayPanel/server.ts),
// kept here for when it's re-enabled.
export const WALLET_FEE_PERCENT: Record<string, number> = {
  ovo: 3,
  dana: 2,
  gopay: 4,
  shopeepay: 3,
};

// Range fallback for a wallet with no WALLET_FEE_PERCENT entry at all (same
// "range, not exact figure" convention as VA_FEE_RANGE) - currently empty,
// since every wallet in WALLET_OPTIONS now has an exact percentage above.
export const WALLET_FEE_RANGE: Record<string, [number, number]> = {};

export function getWalletFeeLabel(code: string | undefined): string | undefined {
  if (!code) return undefined;
  if (WALLET_FEE_PERCENT[code] !== undefined) return `${WALLET_FEE_PERCENT[code]}%`;
  const range = WALLET_FEE_RANGE[code];
  if (!range) return undefined;
  const [min, max] = range;
  return `${min}-${max}%`;
}

export function getBankName(code: string | undefined): string | undefined {
  return BANK_OPTIONS.find(b => b.code === code)?.name;
}

export function getWalletName(code: string | undefined): string | undefined {
  return WALLET_OPTIONS.find(w => w.code === code)?.name;
}
