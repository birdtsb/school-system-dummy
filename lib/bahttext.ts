// An amount in Thai words, as printed on receipts and invoices: 1,250.50 -> หนึ่งพันสองร้อยห้าสิบบาทห้าสิบสตางค์.

const DIGIT = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
const PLACE = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];

/** A whole number below one million, in words. A final 1 after any higher digit is เอ็ด, as in Excel's BAHTTEXT. */
function underMillion(n: number, hasHigher: boolean): string {
  let out = '';
  const s = String(n);
  for (let i = 0; i < s.length; i++) {
    const d = Number(s[i]);
    const place = s.length - i - 1;
    if (d === 0) continue;
    if (place === 1) out += d === 1 ? 'สิบ' : d === 2 ? 'ยี่สิบ' : `${DIGIT[d]}สิบ`;
    else if (place === 0 && d === 1 && (s.length > 1 || hasHigher)) out += 'เอ็ด';
    else out += DIGIT[d] + PLACE[place];
  }
  return out;
}

function words(n: number): string {
  if (n === 0) return DIGIT[0];
  const millions = Math.floor(n / 1_000_000);
  const rest = n % 1_000_000;
  return (millions ? `${words(millions)}ล้าน` : '') + (rest ? underMillion(rest, millions > 0) : '');
}

/** Satang to Thai baht text. Whole baht ends in ถ้วน. */
export function bahtText(satang: number): string {
  const negative = satang < 0;
  const abs = Math.abs(Math.round(satang));
  const baht = Math.floor(abs / 100);
  const st = abs % 100;
  const text = st === 0 ? `${words(baht)}บาทถ้วน` : `${baht ? `${words(baht)}บาท` : ''}${words(st)}สตางค์`;
  return (negative ? 'ลบ' : '') + text;
}
